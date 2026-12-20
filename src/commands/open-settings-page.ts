import { randomBytes } from 'crypto';
import vscode, { window } from 'vscode';

import { Resource } from '../repository.js';
import { RepositoryFactory } from '../repository-factory.js';
import { RepositoryType } from '../repository-type.js';
import { type Crons, setupCrons } from '../crons.js';
import { type RepositorySettings, Settings } from '../settings.js';
import { EXTENSION_NAME } from '../utils/constants.js';
import { Logger } from '../utils/logger.js';
import { unsafeCast } from '../utils/unsafe-cast.js';

export type SettingsPageData = {
	crons?: Crons;
	repository: Partial<RepositorySettings> & {
		type: RepositoryType;
	};
	resources: string[];
};

const $defaultResources: Resource[] = [Resource.Extensions, Resource.Keybindings, Resource.Profiles, Resource.Settings, Resource.Snippets, Resource.UIState];

export const SETTINGS_PAGE_VIEW_ID = 'syncSettings.settingsPage';

let $panel: vscode.WebviewPanel | undefined;

export type SettingsPageMessage = {
	action?: 'download' | 'review' | 'upload';
	command?: string;
	data?: SettingsPageData;
};

export function getSettingsPageData(): SettingsPageData { // {{{
	const settings = Settings.get();
	const config = vscode.workspace.getConfiguration('syncSettings');
	const resources = config.get<string[]>('resources') ?? $defaultResources;
	const crons = config.get<Crons>('crons') ?? {};

	return {
		crons,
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
	else if(message.action) {
		await vscode.commands.executeCommand(`syncSettings.${message.action}`);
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
		if(expression && !/^\S+(?:\s\S+){4,5}$/.test(expression)) {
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
		body {
			color: var(--vscode-foreground);
			font-family: var(--vscode-font-family);
			font-size: var(--vscode-font-size);
			padding: 10px 20px;
		}

		h1 {
			font-size: 1.4em;
		}

		h2 {
			font-size: 1.1em;
		}

		section {
			margin-bottom: 24px;
		}

		.field {
			display: flex;
			flex-direction: column;
			gap: 4px;
			margin-bottom: 10px;
			max-width: 480px;
		}

		.field.checkbox {
			align-items: center;
			flex-direction: row;
			gap: 8px;
		}

		input[type="text"],
		input[type="password"],
		select {
			background: var(--vscode-input-background);
			border: 1px solid var(--vscode-input-border, transparent);
			color: var(--vscode-input-foreground);
			padding: 4px 6px;
		}

		button {
			background: var(--vscode-button-background);
			border: none;
			color: var(--vscode-button-foreground);
			cursor: pointer;
			padding: 6px 14px;
		}

		button:hover {
			background: var(--vscode-button-hoverBackground);
		}

		.actions {
			display: flex;
			gap: 8px;
		}

		#status.ok {
			color: var(--vscode-charts-green, green);
		}

		#status.error {
			color: var(--vscode-errorForeground, red);
		}

		.hint {
			color: var(--vscode-descriptionForeground);
			font-size: 0.9em;
		}
	</style>
</head>
<body>
	<main>
		<h1>${EXTENSION_NAME}</h1>

		<section>
			<h2>Repository</h2>

			<label class="field">
				<span>Method</span>
				<select id="type">
					<option value="dummy">None (dummy)</option>
					<option value="file">Local directory</option>
					<option value="git">Git repository</option>
					<option value="rsync">Remote directory (rsync)</option>
					<option value="webdav">WebDAV</option>
				</select>
				<small class="hint">How and where your settings are synchronized</small>
			</label>

			<label class="field" data-types="file git">
				<span>Path</span>
				<input id="path" type="text" placeholder="~/Development/settings">
				<small class="hint" data-hint="path"></small>
			</label>

			<label class="field" data-types="git rsync webdav">
				<span>URL</span>
				<input id="url" type="text" placeholder="git@github.com:username/settings.git">
				<small class="hint" data-hint="url"></small>
			</label>

			<label class="field" data-types="git">
				<span>Branch</span>
				<input id="branch" type="text" placeholder="master">
				<small class="hint" data-hint="branch"></small>
			</label>

			<label class="field" data-types="rsync">
				<span>Shell</span>
				<input id="shell" type="text" placeholder="ssh">
				<small class="hint" data-hint="shell"></small>
			</label>

			<label class="field" data-types="webdav">
				<span>Username</span>
				<input id="username" type="text">
				<small class="hint" data-hint="username"></small>
			</label>

			<label class="field" data-types="webdav">
				<span>Password</span>
				<input id="password" type="password">
				<small class="hint" data-hint="password"></small>
			</label>
		</section>

		<section>
			<h2>Synchronized resources</h2>
			<small class="hint">What is synchronized between your machines</small>

			<div id="resources"></div>
		</section>

		<section>
			<h2>Quick actions</h2>
			<small class="hint">Run a synchronization now</small>

			<div class="actions">
				<button id="upload">Upload</button>
				<button id="download">Download</button>
				<button id="review">Review</button>
			</div>
		</section>

		<section>
			<h2>Schedule</h2>
			<small class="hint">Automatically run upload, download or review at fixed times — requires the Cron Tasks extension</small>

			<label class="field">
				<span>Upload</span>
				<select id="upload-schedule">
					<option value="off">Off</option>
					<option value="hourly">Every hour</option>
					<option value="sixhours">Every 6 hours</option>
					<option value="daily">Daily (08:00)</option>
					<option value="weekly">Weekly (Monday 08:00)</option>
					<option value="custom">Custom (cron)</option>
				</select>
				<input id="upload-cron" type="text" placeholder="0 */6 * * *">
			</label>

			<label class="field">
				<span>Download</span>
				<select id="download-schedule">
					<option value="off">Off</option>
					<option value="hourly">Every hour</option>
					<option value="sixhours">Every 6 hours</option>
					<option value="daily">Daily (08:00)</option>
					<option value="weekly">Weekly (Monday 08:00)</option>
					<option value="custom">Custom (cron)</option>
				</select>
				<input id="download-cron" type="text" placeholder="0 8 * * *">
			</label>

			<label class="field">
				<span>Review</span>
				<select id="review-schedule">
					<option value="off">Off</option>
					<option value="hourly">Every hour</option>
					<option value="sixhours">Every 6 hours</option>
					<option value="daily">Daily (08:00)</option>
					<option value="weekly">Weekly (Monday 08:00)</option>
					<option value="custom">Custom (cron)</option>
				</select>
				<input id="review-cron" type="text" placeholder="0 8 * * 1">
			</label>
		</section>

		<footer>
			<button id="save">Save</button>
			<span id="status"></span>
		</footer>
	</main>

	<script nonce="${nonce}">
		const api = acquireVsCodeApi();

		const RESOURCES = [
			['settings', 'User settings (settings.json)'],
			['keybindings', 'Keybindings'],
			['extensions', 'Extensions'],
			['snippets', 'Snippets'],
			['tasks', 'Tasks'],
			['mcp', 'MCP servers'],
			['profiles', 'Editor profiles'],
			['profile-associations', 'Profile associations'],
			['uiState', 'UI state'],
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

		const ACTIONS = ['download', 'review', 'upload'];

		const SCHEDULES = {
			daily: '0 8 * * *',
			hourly: '0 * * * *',
			off: '',
			sixhours: '0 */6 * * *',
			weekly: '0 8 * * 1',
		};

		const $type = document.getElementById('type');
		const $resources = document.getElementById('resources');
		const $status = document.getElementById('status');

		for(const [value, label] of RESOURCES) {
			const element = document.createElement('label');
			element.className = 'field checkbox';

			const input = document.createElement('input');
			input.type = 'checkbox';
			input.value = value;
			input.checked = DEFAULT_RESOURCES.includes(value);

			element.append(input, document.createTextNode(label));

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
		}

		$type.addEventListener('change', updateFields);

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
				$select.value = known ?? 'off';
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

		for(const action of ACTIONS) {
			document.getElementById(action + '-schedule').addEventListener('change', () => {
				const $select = document.getElementById(action + '-schedule');
				const $cron = document.getElementById(action + '-cron');

				$cron.style.display = $select.value === 'custom' ? '' : 'none';

				if($select.value !== 'custom') {
					$cron.value = '';
				}
			});

			document.getElementById(action).addEventListener('click', () => api.postMessage({ command: 'run', action }));
		}

		document.getElementById('save').addEventListener('click', () => {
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

			for(const action of ACTIONS) {
				const cron = getCron(action);

				if(cron) {
					crons[action] = cron;
				}
			}

			api.postMessage({ command: 'save', data: { crons, repository, resources } });
		});

		window.addEventListener('message', (event) => {
			const message = event.data;

			if(message.command === 'state') {
				const { crons, repository, resources } = message.data;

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

				for(const action of ACTIONS) {
					setCronUI(action, crons[action]);
				}

				applyGitDetection();

				updateFields();

				$status.textContent = '';
				$status.className = '';
			}
			else if(message.command === 'saved') {
				$status.textContent = 'Saved';
				$status.className = 'ok';
			}
			else if(message.command === 'error') {
				$status.textContent = message.message;
				$status.className = 'error';
			}
		});

		api.postMessage({ command: 'ready' });
	</script>
</body>
</html>`;
} // }}}
