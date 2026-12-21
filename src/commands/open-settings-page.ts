import { randomBytes } from 'crypto';
import vscode, { window } from 'vscode';

import { Resource } from '../repository.js';
import { RepositoryFactory } from '../repository-factory.js';
import { RepositoryType } from '../repository-type.js';
import { type Crons, setupCrons } from '../crons.js';
import { type RepositorySettings, Settings } from '../settings.js';
import { getLastSync, type SyncHistoryEntry } from '../sync-history.js';
import { EXTENSION_NAME } from '../utils/constants.js';
import { getGitBranches } from '../utils/get-git-branches.js';
import { Logger } from '../utils/logger.js';
import { unsafeCast } from '../utils/unsafe-cast.js';

export type SettingsPageData = {
	askBeforeRestart?: boolean;
	crons?: Crons;
	lastSync?: SyncHistoryEntry;
	repository: Partial<RepositorySettings> & {
		type: RepositoryType;
	};
	resources: string[];
};

const $defaultResources: Resource[] = [Resource.Extensions, Resource.Keybindings, Resource.Profiles, Resource.Settings, Resource.Snippets, Resource.UIState];

export const SETTINGS_PAGE_VIEW_ID = 'syncSettings.settingsPage';

let $panel: vscode.WebviewPanel | undefined;
let $viewWebview: vscode.Webview | undefined;

export type SettingsPageMessage = {
	action?: 'download' | 'review' | 'showSyncHistory' | 'sync' | 'upload';
	branches?: string[];
	command?: string;
	data?: SettingsPageData;
	defaultBranch?: string;
	error?: string;
	path?: string;
	url?: string;
};

export function registerSettingsPageWebview(webview: vscode.Webview | undefined): void { // {{{
	$viewWebview = webview;
} // }}}

export async function refreshLastSync(): Promise<void> { // {{{
	try {
		const data = getLastSync();

		await $panel?.webview.postMessage({ command: 'lastSync', data });
		await $viewWebview?.postMessage({ command: 'lastSync', data });
	}
	catch(error: unknown) {
		Logger.error(error);
	}
} // }}}

export function getSettingsPageData(): SettingsPageData { // {{{
	const settings = Settings.get();
	const config = vscode.workspace.getConfiguration('syncSettings');
	const resources = config.get<string[]>('resources') ?? $defaultResources;
	const configuredCrons = config.get<Crons>('crons') ?? {};
	// legacy per-action crons (upload/download/review) migrate to the single smart sync cron
	const migratedSync = configuredCrons.sync ?? configuredCrons.upload ?? configuredCrons.download ?? configuredCrons.review;
	const crons: Crons = migratedSync === undefined ? {} : { sync: migratedSync };
	const lastSync = getLastSync();
	const askBeforeRestart = config.get<boolean>('askBeforeRestart') ?? false;

	return {
		askBeforeRestart,
		crons,
		...(lastSync ? { lastSync } : {}),
		repository: settings.repository,
		resources,
	};
} // }}}

export async function setSettingsPageData(data: SettingsPageData): Promise<void> { // {{{
	const settings = Settings.get();
	// rsync can't use git URLs (GitHub & friends don't run an rsync server), so detect and switch to git
	const repositoryData = data.repository.type === RepositoryType.RSYNC && inferRepositoryType(data.repository.url) === RepositoryType.GIT
		? { ...data.repository, type: RepositoryType.GIT }
		: data.repository;
	const repository = normalizeRepository(settings.repository, repositoryData);
	const crons = data.crons ?? {};

	validateRepository(repository);
	validateCrons(crons);

	await settings.setRepository(repository);

	const resources = Object.values(Resource).filter((resource) => data.resources.includes(resource));

	await vscode.workspace.getConfiguration('syncSettings').update('resources', resources, vscode.ConfigurationTarget.Global);

	await vscode.workspace.getConfiguration('syncSettings').update('crons', crons, vscode.ConfigurationTarget.Global);

	if(data.askBeforeRestart !== undefined) {
		await vscode.workspace.getConfiguration('syncSettings').update('askBeforeRestart', data.askBeforeRestart, vscode.ConfigurationTarget.Global);
	}

	const commands = await vscode.commands.getCommands();

	if(commands.includes('cronTasks.register')) {
		await setupCrons();
	}

	// the settings file watcher can't detect the change (the hash is updated on save), so the repository instance must be dropped explicitly
	await RepositoryFactory.reset();
} // }}}

export async function openSettingsPage(): Promise<void> { // {{{
	if(!$panel) {
		$panel = vscode.window.createWebviewPanel(
			'syncSettings.settingsPage',
			EXTENSION_NAME,
			vscode.ViewColumn.One,
			{
				enableScripts: true,
			},
		);

		$panel.onDidDispose(() => {
			$panel = undefined;
		});

		$panel.webview.onDidReceiveMessage(async (message: SettingsPageMessage) => {
			await handleSettingsPageMessage($panel?.webview, message);
		});

		$panel.webview.html = getSettingsPageHtml($panel.webview);
	}

	await $panel.webview.postMessage({ command: 'state', data: getSettingsPageData() });
} // }}}

export async function handleSettingsPageMessage(webview: vscode.Webview | undefined, message: SettingsPageMessage): Promise<void> { // {{{
	if(message.command === 'ready') {
		await webview?.postMessage({ command: 'state', data: getSettingsPageData() });
	}
	else if(message.command === 'listBranches') {
		const { branches, defaultBranch, error } = await getGitBranches({
			path: message.path,
			url: message.url,
		});

		await webview?.postMessage({ command: 'branches', branches, defaultBranch, error });
	}
	else if(message.action) {
		try {
			await vscode.commands.executeCommand(`syncSettings.${message.action}`);
		}
		finally {
			// fire-and-forget: the command is already done, never let delivery block completion
			void webview?.postMessage({ action: message.action, command: 'actionDone' })?.then(undefined, () => undefined);
		}
	}
	else if(message.command === 'save' && message.data) {
		try {
			await setSettingsPageData(message.data);

			await webview?.postMessage({ command: 'saved' });

			await window.showInformationMessage('Your settings have been saved');
		}
		catch(error: unknown) {
			Logger.error(error);

			await webview?.postMessage({
				command: 'error',
				message: error instanceof Error ? error.message : String(error),
			});
		}
	}
} // }}}

function normalizeRepository(current: RepositorySettings, repository: SettingsPageData['repository']): RepositorySettings { // {{{
	const { messages } = current;

	switch(repository.type) {
		case RepositoryType.DUMMY:
			return {
				messages,
				type: RepositoryType.DUMMY,
			};
		case RepositoryType.FILE:
			return {
				messages,
				path: trim(repository.path),
				type: RepositoryType.FILE,
			};
		case RepositoryType.GIT:
			return {
				branch: trim(repository.branch),
				messages,
				path: trim(repository.path),
				type: RepositoryType.GIT,
				url: trim(repository.url),
			};
		case RepositoryType.RSYNC:
			return {
				messages,
				shell: trim(repository.shell),
				type: RepositoryType.RSYNC,
				url: trim(repository.url),
			};
		case RepositoryType.WEBDAV: {
			// keep the advanced options (authType, ignoreTLSErrors, ...) of the current settings
			const advanced: Record<string, unknown> = { ...current };

			delete advanced.branch;
			delete advanced.path;
			delete advanced.shell;

			return {
				...unsafeCast<RepositorySettings>(advanced),
				messages,
				password: trim(repository.password),
				type: RepositoryType.WEBDAV,
				url: trim(repository.url),
				username: trim(repository.username),
			};
		}
		default:
			throw new Error(`Unknown repository type: ${String(repository.type)}`);
	}
} // }}}

const GIT_REPOSITORY_HOSTS = ['bitbucket.org', 'codeberg.org', 'github.com', 'gitlab.com'];

function inferRepositoryType(url: string | undefined): RepositoryType | undefined {
	if(typeof url !== 'string') {
		return undefined;
	}

	const value = url.trim().toLowerCase();

	if(value.length === 0) {
		return undefined;
	}

	if(value.startsWith('git://') || value.endsWith('.git') || value.includes('.git/')) {
		return RepositoryType.GIT;
	}

	for(const host of GIT_REPOSITORY_HOSTS) {
		if(value.includes(host)) {
			return RepositoryType.GIT;
		}
	}

	return undefined;
}

function validateRepository(repository: RepositorySettings): void { // {{{
	switch(repository.type) {
		case RepositoryType.FILE:
			if(!repository.path) {
				throw new Error('A `file` repository requires a `path` property');
			}
			break;
		case RepositoryType.GIT:
			if(!repository.path && !repository.url) {
				throw new Error('A `git` repository requires a `path` or `url` property');
			}
			break;
		case RepositoryType.RSYNC:
			if(!repository.url) {
				throw new Error('An `rsync` repository requires a `url` property');
			}

			if(/^https?:\/\//i.test(repository.url)) {
				throw new Error('An `rsync` repository cannot use an `http(s)://` URL: git hosts like GitHub do not support rsync. Use the `git` repository type instead, or point rsync to your own server (e.g. `user@host:/path/`)');
			}
			break;
		case RepositoryType.WEBDAV:
			if(!repository.url) {
				throw new Error('A `webdav` repository requires a `url` property');
			}
			break;
		default:
			break;
	}
} // }}}

function validateCrons(crons: Crons): void { // {{{
	for(const [key, expression] of Object.entries(crons)) {
		if(!expression) {
			continue;
		}
		if(!/^\S+(?:\s\S+){4,5}$/.test(expression)) {
			throw new Error(`The \`${key}\` schedule must be a valid cron expression with 5 or 6 fields`);
		}
	}
} // }}}

function trim(value: string | undefined): string | undefined { // {{{
	if(typeof value === 'string' && value.trim().length > 0) {
		return value.trim();
	}
	else {
		return undefined;
	}
} // }}}

export function getSettingsPageHtml(webview: vscode.Webview): string { // {{{
	const nonce = randomBytes(16).toString('hex');

	return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<title>${EXTENSION_NAME}</title>
	<style>
		* {
			box-sizing: border-box;
		}

		body {
			background: var(--vscode-editor-background);
			color: var(--vscode-foreground);
			font-family: var(--vscode-font-family);
			font-size: var(--vscode-font-size);
			margin: 0;
			padding: 0;
		}

		main {
			margin: 0 auto;
			max-width: 46rem;
			padding: 20px 16px 0;
		}

		.sr-only {
			border: 0;
			clip-path: inset(50%);
			height: 1px;
			margin: -1px;
			overflow: hidden;
			padding: 0;
			position: absolute;
			white-space: nowrap;
			width: 1px;
		}

		.page-header {
			margin-bottom: 20px;
		}

		h1 {
			font-size: 1.5em;
			font-weight: 600;
			line-height: 1.2;
			margin: 0 0 6px;
		}

		.subtitle {
			color: var(--vscode-descriptionForeground);
			line-height: 1.5;
			margin: 0;
			max-width: 36rem;
		}

		.header-meta {
			align-items: center;
			display: flex;
			flex-wrap: wrap;
			gap: 8px;
			margin: 12px 0 0;
		}

		.badge {
			border: 1px solid var(--vscode-editorWidget-border, var(--vscode-panel-border));
			border-radius: 999px;
			color: var(--vscode-descriptionForeground);
			display: inline-flex;
			font-size: 0.9em;
			gap: 6px;
			padding: 2px 10px;
		}

		.badge strong {
			color: var(--vscode-foreground);
			font-weight: 600;
		}

		.last-sync-row {
			align-items: center;
			display: flex;
			flex-wrap: wrap;
			gap: 12px 16px;
			justify-content: space-between;
		}

		.last-sync-value {
			color: var(--vscode-descriptionForeground);
			line-height: 1.5;
			margin: 0;
		}

		#history {
			flex: none;
		}

		.branch-row {
			display: flex;
			gap: 8px;
		}

		.branch-row input {
			flex: 1;
			min-width: 0;
		}

		.branch-row button {
			align-items: center;
			display: inline-flex;
			flex: none;
			gap: 6px;
		}

		section.card {
			border: 1px solid var(--vscode-editorWidget-border, var(--vscode-panel-border));
			border-radius: 8px;
			margin-bottom: 16px;
			padding: 18px 20px 20px;
		}

		section.card h2 {
			align-items: center;
			display: flex;
			font-size: 1.05em;
			font-weight: 600;
			gap: 8px;
			margin: 0 0 4px;
		}

		.section-desc {
			color: var(--vscode-descriptionForeground);
			font-size: 0.95em;
			line-height: 1.5;
			margin: 0 0 16px;
		}

		.section-head {
			align-items: flex-start;
			display: flex;
			flex-wrap: wrap;
			gap: 8px 16px;
			justify-content: space-between;
			margin-bottom: 16px;
		}

		.section-head .section-desc {
			margin-bottom: 0;
		}

		.selection-actions {
			display: flex;
			gap: 8px;
		}

		fieldset {
			border: 0;
			margin: 0;
			min-width: 0;
			padding: 0;
		}

		.fields {
			display: grid;
			gap: 0 16px;
			grid-template-columns: 1fr;
		}

		.field {
			display: flex;
			flex-direction: column;
			gap: 6px;
			margin-bottom: 14px;
			min-width: 0;
		}

		.field.wide {
			grid-column: 1 / -1;
		}

		label {
			font-weight: 600;
		}

		input[type="text"],
		input[type="password"],
		select {
			background: var(--vscode-input-background);
			border: 1px solid var(--vscode-input-border, var(--vscode-editorWidget-border));
			border-radius: 4px;
			color: var(--vscode-input-foreground);
			font: inherit;
			min-height: 2rem;
			padding: 6px 8px;
			width: 100%;
		}

		input::placeholder {
			color: var(--vscode-input-placeholderForeground);
		}

		input:focus-visible,
		select:focus-visible,
		button:focus-visible {
			outline: 1px solid var(--vscode-focusBorder);
			outline-offset: 1px;
		}

		button.busy {
			cursor: progress;
			opacity: 0.75;
			pointer-events: none;
		}

		button.busy svg {
			display: none;
		}

		button.busy::before {
			animation: sync-spin 0.9s linear infinite;
			border: 2px solid currentColor;
			border-radius: 50%;
			border-top-color: transparent;
			content: '';
			flex: none;
			height: 14px;
			width: 14px;
		}

		@keyframes sync-spin {
			to {
				transform: rotate(360deg);
			}
		}

		@media (prefers-reduced-motion: reduce) {
			button.busy::before {
				animation: none;
			}
		}

		.hint {
			color: var(--vscode-descriptionForeground);
			font-size: 0.9em;
			line-height: 1.45;
		}

		.hint:empty {
			display: none;
		}

		.note {
			border: 1px solid var(--vscode-editorWidget-border, var(--vscode-panel-border));
			border-radius: 6px;
			color: var(--vscode-descriptionForeground);
			display: flex;
			gap: 10px;
			line-height: 1.5;
			padding: 10px 12px;
		}

		.note[hidden] {
			display: none;
		}

		.note svg {
			flex: none;
			margin-top: 2px;
		}

		.resources-grid {
			display: grid;
			gap: 8px;
			grid-template-columns: 1fr;
		}

		.resource-option {
			align-items: flex-start;
			border: 1px solid var(--vscode-editorWidget-border, var(--vscode-panel-border));
			border-radius: 6px;
			cursor: pointer;
			display: flex;
			gap: 10px;
			min-height: 44px;
			padding: 10px 12px;
			transition: background-color 0.15s ease, border-color 0.15s ease;
		}

		.resource-option:hover {
			background: var(--vscode-list-hoverBackground);
		}

		.resource-option:has(input:checked) {
			background: var(--vscode-editorWidget-background, transparent);
			border-color: var(--vscode-focusBorder);
		}

		.resource-option input {
			accent-color: var(--vscode-button-background);
			cursor: pointer;
			flex: none;
			height: 16px;
			margin: 2px 0 0;
			width: 16px;
		}

		.resource-text {
			display: flex;
			flex-direction: column;
			gap: 2px;
			min-width: 0;
		}

		.resource-name {
			font-weight: 600;
		}

		.resource-desc {
			color: var(--vscode-descriptionForeground);
			font-size: 0.9em;
			line-height: 1.4;
		}

		button {
			align-items: center;
			background: var(--vscode-button-secondaryBackground);
			border: 1px solid var(--vscode-button-border, transparent);
			border-radius: 4px;
			color: var(--vscode-button-secondaryForeground);
			cursor: pointer;
			display: inline-flex;
			font: inherit;
			gap: 6px;
			justify-content: center;
			padding: 6px 14px;
			transition: background-color 0.15s ease;
		}

		button:hover {
			background: var(--vscode-button-secondaryHoverBackground);
		}

		button.primary {
			background: var(--vscode-button-background);
			color: var(--vscode-button-foreground);
		}

		button.primary:hover {
			background: var(--vscode-button-hoverBackground);
		}

		button:disabled {
			cursor: default;
			opacity: 0.6;
		}

		button.small {
			font-size: 0.9em;
			padding: 3px 10px;
		}

		button svg {
			flex: none;
		}

		.actions {
			display: flex;
			flex-wrap: wrap;
			gap: 8px;
		}

		.actions button {
			flex: 1 1 8rem;
			padding-block: 8px;
		}

		.schedule-row {
			display: grid;
			gap: 6px;
			grid-template-columns: 1fr;
			padding: 12px 0;
		}

		.schedule-row + .schedule-row {
			border-top: 1px solid var(--vscode-editorWidget-border, var(--vscode-panel-border));
		}

		.schedule-row:first-child {
			padding-top: 0;
		}

		.schedule-row:last-child {
			padding-bottom: 0;
		}

		.restart-option {
			border-top: 1px solid var(--vscode-editorWidget-border, var(--vscode-panel-border));
			margin-top: 4px;
			padding-top: 14px;
		}

		.restart-option label {
			align-items: center;
			display: inline-flex;
			font-weight: 600;
			gap: 8px;
		}

		.restart-option .section-desc {
			margin-bottom: 0;
			margin-top: 6px;
		}

		.schedule-controls {
			display: flex;
			flex-direction: column;
			gap: 6px;
			min-width: 0;
		}

		.form-footer {
			align-items: center;
			background: var(--vscode-editor-background);
			border-top: 1px solid var(--vscode-panel-border, var(--vscode-editorWidget-border));
			bottom: 0;
			display: flex;
			flex-wrap: wrap;
			gap: 12px;
			margin: 4px -16px 0;
			padding: 12px 16px calc(12px + env(safe-area-inset-bottom, 0px));
			position: sticky;
			z-index: 10;
		}

		#save {
			min-width: 7.5rem;
		}

		#status {
			font-size: 0.95em;
		}

		#status.dirty {
			color: var(--vscode-descriptionForeground);
		}

		#status.ok {
			color: var(--vscode-charts-green, var(--vscode-foreground));
		}

		#status.error {
			color: var(--vscode-errorForeground, red);
		}

		@media (min-width: 34rem) {
			.fields {
				grid-template-columns: 1fr 1fr;
			}

			.resources-grid {
				grid-template-columns: 1fr 1fr;
			}

			.schedule-row {
				align-items: center;
				grid-template-columns: 9rem 1fr;
			}
		}

		@media (min-width: 56rem) {
			.resources-grid {
				grid-template-columns: 1fr 1fr 1fr;
			}
		}

		@media (prefers-reduced-motion: reduce) {
			* {
				transition: none !important;
			}
		}
	</style>
</head>
<body>
	<main>
	<form id="settings-form" aria-labelledby="page-title">
		<header class="page-header">
			<h1 id="page-title">${EXTENSION_NAME}</h1>
			<p class="subtitle">Synchronize your editor settings, extensions, keybindings, snippets and tasks across machines.</p>
			<p class="header-meta"><span class="badge">Repository <strong id="method-summary">—</strong></span></p>
		</header>

		<section class="card" aria-labelledby="last-sync-heading">
			<div class="last-sync-row">
				<div>
					<h2 id="last-sync-heading">Last synchronization</h2>
					<p class="last-sync-value" id="last-sync">No synchronizations yet</p>
				</div>
				<button type="button" id="history">
					<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="6.5"/><path d="M8 4.5V8l2.5 1.5"/></svg>
					View history
				</button>
			</div>
		</section>

		<section class="card" aria-labelledby="repository-heading">
			<h2 id="repository-heading">Repository</h2>
			<p class="section-desc">Choose where your synchronized settings are stored.</p>

			<div class="field">
				<label for="type">Method</label>
				<select id="type" name="type" aria-describedby="type-hint">
					<option value="dummy">None (dummy)</option>
					<option value="file">Local directory</option>
					<option value="git">Git repository</option>
					<option value="rsync">Remote directory (rsync)</option>
					<option value="webdav">WebDAV</option>
				</select>
				<small class="hint" id="type-hint">How and where your settings are synchronized</small>
			</div>

			<div class="fields">
				<div class="field wide" data-types="file git">
					<label for="path">Path</label>
					<input id="path" name="path" type="text" placeholder="~/Development/settings" aria-describedby="path-hint" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false">
					<small class="hint" id="path-hint" data-hint="path"></small>
				</div>

				<div class="field wide" data-types="git rsync webdav">
					<label for="url">URL</label>
					<input id="url" name="url" type="text" placeholder="git@github.com:username/settings.git" aria-describedby="url-hint" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false">
					<small class="hint" id="url-hint" data-hint="url"></small>
				</div>

				<div class="field" data-types="git">
					<label for="branch">Branch</label>
					<div class="branch-row">
						<input id="branch" name="branch" type="text" list="branch-list" placeholder="master" aria-describedby="branch-hint" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false">
						<datalist id="branch-list"></datalist>
						<button type="button" id="branch-refresh" aria-label="Refresh branch list">
							<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9"/><path d="M13.8 1.6v3.1h-3.1"/></svg>
							Refresh
						</button>
					</div>
					<small class="hint" id="branch-hint" data-hint="branch"></small>
				</div>

				<div class="field" data-types="rsync">
					<label for="shell">Shell</label>
					<input id="shell" name="shell" type="text" placeholder="ssh" aria-describedby="shell-hint" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false">
					<small class="hint" id="shell-hint" data-hint="shell"></small>
				</div>

				<div class="field" data-types="webdav">
					<label for="username">Username</label>
					<input id="username" name="username" type="text" aria-describedby="username-hint" autocomplete="username" autocorrect="off" autocapitalize="none" spellcheck="false">
					<small class="hint" id="username-hint" data-hint="username"></small>
				</div>

				<div class="field" data-types="webdav">
					<label for="password">Password</label>
					<input id="password" name="password" type="password" aria-describedby="password-hint" autocomplete="current-password">
					<small class="hint" id="password-hint" data-hint="password"></small>
				</div>
			</div>

			<div class="note" id="dummy-note" hidden>
				<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="6.5"/><path d="M3.5 3.5l9 9"/></svg>
				<span>No synchronization is configured. Choose a method above to start syncing your settings.</span>
			</div>
		</section>

		<section class="card" aria-labelledby="resources-heading">
			<div class="section-head">
				<div>
					<h2 id="resources-heading">Synchronized resources</h2>
					<p class="section-desc">Select what is synchronized between your machines.</p>
				</div>
				<div class="selection-actions">
					<button type="button" class="small" id="resources-all">Select all</button>
					<button type="button" class="small" id="resources-none">Select none</button>
				</div>
			</div>

			<fieldset>
				<legend class="sr-only">Synchronized resources</legend>
				<div id="resources" class="resources-grid"></div>
			</fieldset>
		</section>

		<section class="card" aria-labelledby="schedule-heading">
			<h2 id="schedule-heading">Schedule</h2>
			<p class="section-desc">At the set time, Sync Settings reviews your local and remote settings and then uploads or downloads automatically. If both sides changed, it asks you to choose. Custom schedules use a cron expression with 5 or 6 fields and require the Cron Tasks extension.</p>

			<fieldset>
				<legend class="sr-only">Schedule</legend>

				<div class="schedule-row">
					<label for="sync-schedule">Sync</label>
					<div class="schedule-controls">
						<select id="sync-schedule" name="sync-schedule">
							<option value="off">Off</option>
							<option value="tenminutes">Every 10 minutes</option>
							<option value="thirtyminutes">Every 30 minutes</option>
							<option value="hourly">Every hour</option>
							<option value="sixhours">Every 6 hours</option>
							<option value="daily">Daily (08:00)</option>
							<option value="weekly">Weekly (Monday 08:00)</option>
							<option value="custom">Custom (cron)</option>
						</select>
						<input id="sync-cron" name="sync-cron" type="text" placeholder="0 * * * *" aria-label="Custom cron expression for sync" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false">
					</div>
				</div>
			
			</fieldset>

			<div class="restart-option">
				<label for="ask-before-restart">
					<input id="ask-before-restart" name="ask-before-restart" type="checkbox">
					Ask before restarting the editor after a download
				</label>
				<p class="section-desc">When a download requires restarting the editor, ask for confirmation first and restart only if confirmed. If unchecked, changes are applied without restarting automatically; restart the editor manually.</p>
			</div>
		</section>

		<section class="card" aria-labelledby="actions-heading">
			<h2 id="actions-heading">Quick actions</h2>
			<p class="section-desc">Run a synchronization now using your saved settings. Save your changes first if you just edited the configuration above.</p>

			<div class="actions">
				<button type="button" id="sync">
					<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 12.5v-9M3 5.5 5 3.5l2 2M11 3.5v9M9 10.5l2 2 2-2"/></svg>
					Sync
				</button>
				<button type="button" id="upload">
					<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M8 12.5v-9M4.8 6.8 8 3.6l3.2 3.2M2.5 13.5h11"/></svg>
					Upload
				</button>
				<button type="button" id="download">
					<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M8 3.5v9M4.8 9.2 8 12.4l3.2-3.2M2.5 13.5h11"/></svg>
					Download
				</button>
				<button type="button" id="review">
					<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z"/><circle cx="8" cy="8" r="2.5"/></svg>
					Review
				</button>
			</div>
		</section>

		<footer class="form-footer">
			<button type="submit" id="save" class="primary">Save changes</button>
			<span id="status" role="status" aria-live="polite" aria-atomic="true"></span>
		</footer>
	</form>
	</main>

	<script nonce="${nonce}">
		const api = acquireVsCodeApi();

		const RESOURCES = [
			['settings', 'User settings (settings.json)', 'settings.json'],
			['keybindings', 'Keybindings', 'keybindings.json'],
			['extensions', 'Extensions', 'Installed extensions list'],
			['snippets', 'Snippets', 'User snippets'],
			['tasks', 'Tasks', 'tasks.json'],
			['mcp', 'MCP servers', 'mcp.json configuration'],
			['profiles', 'Editor profiles', 'Profile settings and extensions'],
			['profile-associations', 'Profile associations', 'Workspace profile associations'],
			['uiState', 'UI state', 'Window and panel state'],
		];

		const DEFAULT_RESOURCES = ['extensions', 'keybindings', 'profiles', 'settings', 'snippets', 'uiState'];

		const HINTS = {
			branch: {
				git: 'Git branch to sync on (default: master)',
			},
			password: {
				webdav: 'WebDAV password (optional)',
			},
			path: {
				file: 'Local directory where the settings files are stored',
				git: 'Local git repository used to sync (leave it empty to use the URL instead)',
			},
			shell: {
				rsync: 'Shell used by rsync (default: ssh)',
			},
			url: {
				git: 'Remote git repository to sync with',
				rsync: 'Remote directory, e.g. user@host:~/settings',
				webdav: 'WebDAV directory to sync with',
			},
			username: {
				webdav: 'WebDAV username (optional)',
			},
		};

		const CRON_ACTIONS = ['sync'];
		const QUICK_ACTIONS = ['download', 'review', 'sync', 'upload'];

		const SCHEDULES = {
			daily: '0 8 * * *',
			hourly: '0 * * * *',
			off: '',
			sixhours: '0 */6 * * *',
			tenminutes: '*/10 * * * *',
			thirtyminutes: '*/30 * * * *',
			weekly: '0 8 * * 1',
		};

		const $type = document.getElementById('type');
		const $resources = document.getElementById('resources');
		const $status = document.getElementById('status');
		const $save = document.getElementById('save');
		const $methodSummary = document.getElementById('method-summary');
		const $dummyNote = document.getElementById('dummy-note');
		const $lastSync = document.getElementById('last-sync');
		const $branch = document.getElementById('branch');
		const $branchList = document.getElementById('branch-list');
		const $branchHint = document.getElementById('branch-hint');
		const $branchRefresh = document.getElementById('branch-refresh');

		for(const [value, label, description] of RESOURCES) {
			const element = document.createElement('label');
			element.className = 'resource-option';

			const input = document.createElement('input');
			input.type = 'checkbox';
			input.value = value;
			input.checked = DEFAULT_RESOURCES.includes(value);

			const text = document.createElement('span');
			text.className = 'resource-text';

			const name = document.createElement('span');
			name.className = 'resource-name';
			name.textContent = label;

			const desc = document.createElement('span');
			desc.className = 'resource-desc';
			desc.textContent = description;

			text.append(name, desc);
			element.append(input, text);

			$resources.append(element);
		}

		function updateFields() {
			const type = $type.value;

			for(const field of document.querySelectorAll('[data-types]')) {
				field.style.display = field.dataset.types.split(' ').includes(type) ? '' : 'none';
			}

			for(const hint of document.querySelectorAll('[data-hint]')) {
				const hints = HINTS[hint.dataset.hint];

				hint.textContent = hints?.[type] ?? '';
			}

			if($methodSummary) {
				$methodSummary.textContent = $type.options[$type.selectedIndex]?.text ?? type;
			}

			if($dummyNote) {
				$dummyNote.hidden = type !== 'dummy';
			}

			document.getElementById('path').required = type === 'file';
			document.getElementById('url').required = type === 'rsync' || type === 'webdav';

			renderBranchHint();

			if(type === 'git') {
				requestBranches();
			}
		}

		function markDirty() {
			if($status.textContent === 'Saving…') {
				return;
			}

			$status.textContent = 'Unsaved changes';
			$status.className = 'dirty';
		}

		$type.addEventListener('change', updateFields);

		const $form = document.getElementById('settings-form');
		$form.addEventListener('input', markDirty);
		$form.addEventListener('change', markDirty);

		document.getElementById('resources-all').addEventListener('click', () => {
			for(const element of $resources.querySelectorAll('input')) {
				element.checked = true;
			}

			markDirty();
		});

		document.getElementById('resources-none').addEventListener('click', () => {
			for(const element of $resources.querySelectorAll('input')) {
				element.checked = false;
			}

			markDirty();
		});

		const REPOSITORY_LABELS = {
			dummy: 'None (dummy)',
			file: 'Local directory',
			git: 'Git repository',
			rsync: 'Remote directory (rsync)',
			webdav: 'WebDAV',
		};

		function renderLastSync(lastSync) {
			if(!$lastSync) {
				return;
			}

			if(!lastSync) {
				$lastSync.textContent = 'No synchronizations yet — run an upload or download and it will appear here.';

				return;
			}

			const action = lastSync.action === 'upload' ? 'Upload' : 'Download';
			const result = lastSync.status === 'success' ? 'succeeded' : 'failed';
			const when = new Date(lastSync.date).toLocaleString();
			const repository = REPOSITORY_LABELS[lastSync.repository] ?? lastSync.repository;

			$lastSync.textContent = action + ' ' + result + ' · ' + when + ' · ' + repository;
		}

		document.getElementById('history').addEventListener('click', () => api.postMessage({ action: 'showSyncHistory' }));

		let branchInfo = { branches: [], defaultBranch: '', error: '', loaded: false };
		let branchTimer;

		function renderBranchHint() {
			if(!$branchHint) {
				return;
			}

			const value = $branch.value.trim();

			if(branchInfo.error) {
				$branchHint.textContent = 'Could not load branches (' + branchInfo.error + '). Type any branch name to create a new one.';

				return;
			}

			if(!branchInfo.loaded) {
				$branchHint.textContent = 'Git branch to sync on (default: master)';

				return;
			}

			if(value === '') {
				$branchHint.textContent = branchInfo.defaultBranch && branchInfo.defaultBranch !== 'master'
					? 'Empty uses master, but the remote default branch is ' + branchInfo.defaultBranch + '.'
					: 'Git branch to sync on (default: master)';

				return;
			}

			$branchHint.textContent = branchInfo.branches.includes(value)
				? 'Git branch to sync on (default: master)'
				: 'Branch "' + value + '" does not exist yet and will be created on the first upload.';
		}

		function requestBranches() {
			if($type.value !== 'git') {
				return;
			}

			branchInfo.loaded = false;
			setBusy($branchRefresh, true);
			renderBranchHint();

			api.postMessage({
				command: 'listBranches',
				path: document.getElementById('path').value.trim(),
				url: document.getElementById('url').value.trim(),
			});
		}

		function scheduleBranches() {
			clearTimeout(branchTimer);
			branchTimer = setTimeout(requestBranches, 600);
		}

		$branch.addEventListener('input', renderBranchHint);
		document.getElementById('branch-refresh').addEventListener('click', requestBranches);
		document.getElementById('path').addEventListener('input', scheduleBranches);
		document.getElementById('url').addEventListener('input', scheduleBranches);

		function looksLikeGitUrl(value) {
			if(typeof value !== 'string') {
				return false;
			}

			value = value.trim().toLowerCase();

			if(value.length === 0) {
				return false;
			}

			if(value.startsWith('git://') || value.endsWith('.git') || value.includes('.git/')) {
				return true;
			}

			const hosts = ['bitbucket.org', 'codeberg.org', 'github.com', 'gitlab.com'];

			for(const host of hosts) {
				if(value.includes(host)) {
					return true;
				}
			}

			return false;
		}

		// rsync can't use git URLs, so switch the method to git as soon as one is detected
		function applyGitDetection() {
			if($type.value === 'rsync' && looksLikeGitUrl(document.getElementById('url').value)) {
				$type.value = 'git';
				updateFields();
			}
		}

		document.getElementById('url').addEventListener('input', applyGitDetection);

		updateFields();

		function setCronUI(action, cron) {
			const $select = document.getElementById(action + '-schedule');
			const $cron = document.getElementById(action + '-cron');
			const known = Object.keys(SCHEDULES).find((key) => SCHEDULES[key] === cron);

			if(known === undefined && cron) {
				$select.value = 'custom';
				$cron.value = cron;
				$cron.style.display = '';
			}
			else {
				$select.value = known ?? 'hourly';
				$cron.value = '';
				$cron.style.display = 'none';
			}
		}

		function getCron(action) {
			const $select = document.getElementById(action + '-schedule');
			const $cron = document.getElementById(action + '-cron');

			if($select.value === 'custom') {
				return $cron.value.trim();
			}

			return SCHEDULES[$select.value];
		}

		function setBusy(button, busy) {
			if(!button) {
				return;
			}

			button.classList.toggle('busy', busy);
			button.disabled = busy;
		}

		function clearQuickActions() {
			for(const action of QUICK_ACTIONS) {
				setBusy(document.getElementById(action), false);
			}
		}

		for(const action of CRON_ACTIONS) {
			document.getElementById(action + '-schedule').addEventListener('change', () => {
				const $select = document.getElementById(action + '-schedule');
				const $cron = document.getElementById(action + '-cron');

				$cron.style.display = $select.value === 'custom' ? '' : 'none';

				if($select.value !== 'custom') {
					$cron.value = '';
				}
			});
		}

		for(const action of QUICK_ACTIONS) {
			document.getElementById(action).addEventListener('click', () => {
				setBusy(document.getElementById(action), true);
				api.postMessage({ command: 'run', action });
			});
		}

		document.getElementById('settings-form').addEventListener('submit', (event) => {
			event.preventDefault();

			const val = (id) => {
				const value = document.getElementById(id).value.trim();

				return value === '' ? undefined : value;
			};

			const type = $type.value;
			const repository = { type };

			if(type === 'file') {
				repository.path = val('path');
			}
			else if(type === 'git') {
				repository.path = val('path');
				repository.url = val('url');
				repository.branch = val('branch');
			}
			else if(type === 'rsync') {
				repository.url = val('url');
				repository.shell = val('shell');
			}
			else if(type === 'webdav') {
				repository.url = val('url');
				repository.username = val('username');
				repository.password = val('password');
			}

			const resources = Array.from($resources.querySelectorAll('input:checked')).map((element) => element.value);

			const crons = {};

			for(const action of CRON_ACTIONS) {
				crons[action] = getCron(action);
			}

			setBusy($save, true);
			$status.textContent = 'Saving…';
			$status.className = 'dirty';

			api.postMessage({ command: 'save', data: { askBeforeRestart: document.getElementById('ask-before-restart').checked, crons, repository, resources } });
		});

		window.addEventListener('message', (event) => {
			const message = event.data;

			if(message.command === 'state') {
				const { askBeforeRestart, crons, lastSync, repository, resources } = message.data;

				document.getElementById('ask-before-restart').checked = askBeforeRestart === true;

				$type.value = repository.type;
				document.getElementById('path').value = repository.path ?? '';
				document.getElementById('url').value = repository.url ?? '';
				document.getElementById('branch').value = repository.branch ?? '';
				document.getElementById('shell').value = repository.shell ?? '';
				document.getElementById('username').value = repository.username ?? '';
				document.getElementById('password').value = repository.password ?? '';

				for(const element of $resources.querySelectorAll('input')) {
					element.checked = resources.includes(element.value);
				}

				for(const action of CRON_ACTIONS) {
					setCronUI(action, crons[action]);
				}

				applyGitDetection();

				updateFields();
				renderLastSync(lastSync);

				$status.textContent = '';
				$status.className = '';
				setBusy($save, false);
			}
			else if(message.command === 'branches') {
				setBusy($branchRefresh, false);
				branchInfo = {
					branches: Array.isArray(message.branches) ? message.branches : [],
					defaultBranch: message.defaultBranch ?? '',
					error: message.error ?? '',
					loaded: !message.error,
				};

				$branchList.textContent = '';

				for(const name of branchInfo.branches) {
					const option = document.createElement('option');

					option.value = name;
					$branchList.append(option);
				}

				renderBranchHint();
			}
			else if(message.command === 'lastSync') {
				renderLastSync(message.data);
				// a sync attempt records history (and posts this) when it finishes, so it also clears any running spinner even if the actionDone message was missed
				clearQuickActions();
			}
			else if(message.command === 'actionDone') {
				clearQuickActions();
			}
			else if(message.command === 'saved') {
				setBusy($save, false);
				$status.textContent = 'Saved';
				$status.className = 'ok';
			}
			else if(message.command === 'error') {
				setBusy($save, false);
				$status.textContent = message.message;
				$status.className = 'error';
			}
		});

		api.postMessage({ command: 'ready' });
	</script>
</body>
</html>`;
} // }}}
