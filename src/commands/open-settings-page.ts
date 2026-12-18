import { randomBytes } from 'crypto';
import vscode, { window } from 'vscode';

import { Resource } from '../repository.js';
import { RepositoryFactory } from '../repository-factory.js';
import { RepositoryType } from '../repository-type.js';
import { type RepositorySettings, Settings } from '../settings.js';
import { EXTENSION_NAME } from '../utils/constants.js';
import { Logger } from '../utils/logger.js';
import { unsafeCast } from '../utils/unsafe-cast.js';

export type SettingsPageData = {
	repository: Partial<RepositorySettings> & {
		type: RepositoryType;
	};
	resources: string[];
};

const $defaultResources: Resource[] = [Resource.Extensions, Resource.Keybindings, Resource.Settings, Resource.Snippets, Resource.UIState];

let $panel: vscode.WebviewPanel | undefined;

export function getSettingsPageData(): SettingsPageData { // {{{
	const settings = Settings.get();
	const resources = vscode.workspace.getConfiguration('syncSettings').get<string[]>('resources') ?? $defaultResources;

	return {
		repository: settings.repository,
		resources,
	};
} // }}}

export async function setSettingsPageData(data: SettingsPageData): Promise<void> { // {{{
	const settings = Settings.get();
	const repository = normalizeRepository(settings.repository, data.repository);

	validateRepository(repository);

	await settings.setRepository(repository);

	const resources = Object.values(Resource).filter((resource) => data.resources.includes(resource));

	await vscode.workspace.getConfiguration('syncSettings').update('resources', resources, vscode.ConfigurationTarget.Global);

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

		$panel.webview.onDidReceiveMessage(async (message: { command?: string; data?: SettingsPageData }) => {
			if(message.command === 'save' && message.data) {
				try {
					await setSettingsPageData(message.data);

					await $panel?.webview.postMessage({ command: 'saved' });

					await window.showInformationMessage('Your settings have been saved');
				}
				catch(error: unknown) {
					Logger.error(error);

					await $panel?.webview.postMessage({
						command: 'error',
						message: error instanceof Error ? error.message : String(error),
					});
				}
			}
		});

		$panel.webview.html = getHtml($panel.webview);
	}

	await $panel.webview.postMessage({ command: 'state', data: getSettingsPageData() });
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

function trim(value: string | undefined): string | undefined { // {{{
	if(typeof value === 'string' && value.trim().length > 0) {
		return value.trim();
	}
	else {
		return undefined;
	}
} // }}}

function getHtml(webview: vscode.Webview): string { // {{{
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

		#status.ok {
			color: var(--vscode-charts-green, green);
		}

		#status.error {
			color: var(--vscode-errorForeground, red);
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
			</label>

			<label class="field" data-types="file git">
				<span>Path</span>
				<input id="path" type="text" placeholder="~/Development/settings">
			</label>

			<label class="field" data-types="git rsync webdav">
				<span>URL</span>
				<input id="url" type="text" placeholder="git@github.com:username/settings.git">
			</label>

			<label class="field" data-types="git">
				<span>Branch</span>
				<input id="branch" type="text" placeholder="master">
			</label>

			<label class="field" data-types="rsync">
				<span>Shell</span>
				<input id="shell" type="text" placeholder="ssh">
			</label>

			<label class="field" data-types="webdav">
				<span>Username</span>
				<input id="username" type="text">
			</label>

			<label class="field" data-types="webdav">
				<span>Password</span>
				<input id="password" type="password">
			</label>
		</section>

		<section>
			<h2>Synchronized resources</h2>

			<div id="resources"></div>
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

		const DEFAULT_RESOURCES = ['extensions', 'keybindings', 'settings', 'snippets', 'uiState'];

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
		}

		$type.addEventListener('change', updateFields);
		updateFields();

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

			api.postMessage({ command: 'save', data: { repository, resources } });
		});

		window.addEventListener('message', (event) => {
			const message = event.data;

			if(message.command === 'state') {
				const { repository, resources } = message.data;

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
	</script>
</body>
</html>`;
} // }}}
