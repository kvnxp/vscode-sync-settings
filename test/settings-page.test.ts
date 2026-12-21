import chai, { expect } from 'chai';
import chaiAsPromised from 'chai-as-promised';
import { vol } from 'memfs';
import yaml from 'yaml';

import { context } from './mocks/context.js';
import * as vscode from './mocks/vscode.js';
import { getSettingsPageData, handleSettingsPageMessage, loadSyncHistory, RepositoryFactory, RepositoryType, review, setSettingsPageData, Settings, type SettingsPageMessage, settingsPageViewProvider } from './rewires/settings-page.js';
import { fixtures } from './utils/fixtures.js';
import { unsafeCast } from '../src/utils/unsafe-cast.js';

chai.use(chaiAsPromised);

function readSettingsFile(): Record<string, unknown> {
	return unsafeCast<Record<string, unknown>>(yaml.parse(String(vol.readFileSync('/globalStorage/extension/settings.yml', 'utf8'))));
}

function stubInformationMessage(choice: string | undefined, sent: string[]): void {
	let first = true;

	unsafeCast<{ showInformationMessage: (message: string) => Promise<string | undefined> }>(vscode.vscode.window).showInformationMessage = async (message: string) => {
		sent.push(message);

		if(first) {
			first = false;

			return choice;
		}

		return undefined;
	};
}

describe('settings page', () => {
	const dotsyncFxt = fixtures('dotsync');
	const extensionsFxt = fixtures('extensions');
	const settingsFxt = fixtures('settings');
	const userSettingsFxt = fixtures('user-settings');

	beforeEach(async () => { // {{{
		vol.reset();
		vscode.reset();

		vol.fromJSON({
			'/globalStorage/extension/settings.yml': settingsFxt.yml.default,
		});

		await RepositoryFactory.reset();
		await Settings.load(context);
		await loadSyncHistory(context);
	}); // }}}

	describe('get', () => { // {{{
		it('default resources', () => { // {{{
			const data = getSettingsPageData();

			expect(data.repository).to.eql({
				path: '/repository',
				type: 'file',
			});
			expect(data.resources).to.eql([
				'extensions',
				'keybindings',
				'profiles',
				'settings',
				'snippets',
				'uiState',
			]);
		}); // }}}

		it('configured resources', () => { // {{{
			vscode.setSettings({
				'syncSettings.resources': ['settings', 'tasks'],
			});

			const data = getSettingsPageData();

			expect(data.resources).to.eql(['settings', 'tasks']);
		}); // }}}
	}); // }}}

	describe('set', () => { // {{{
		it('file repository', async () => { // {{{
			await setSettingsPageData({
				repository: {
					path: '/other',
					type: RepositoryType.FILE,
				},
				resources: ['settings', 'tasks'],
			});

			expect(readSettingsFile()).to.eql({
				hostname: '',
				profile: 'main',
				repository: {
					path: '/other',
					type: 'file',
				},
			});

			expect(getSettingsPageData().resources).to.eql(['settings', 'tasks']);

			const repository = await RepositoryFactory.get();

			expect(repository.type).to.eql('file');
			expect(repository.getRepositoryPath()).to.eql('/other');
		}); // }}}

		it('dummy repository', async () => { // {{{
			await setSettingsPageData({
				repository: {
					type: RepositoryType.DUMMY,
				},
				resources: ['settings'],
			});

			const repository = await RepositoryFactory.get();

			expect(repository.type).to.eql('dummy');
		}); // }}}

		it('webdav repository', async () => { // {{{
			await setSettingsPageData({
				repository: {
					type: RepositoryType.WEBDAV,
					url: 'http://localhost:9988/webdav/server',
					username: 'webdav-user',
					password: 'pa$$w0rd!',
				},
				resources: ['settings'],
			});

			expect(readSettingsFile().repository).to.eql({
				type: 'webdav',
				url: 'http://localhost:9988/webdav/server',
				username: 'webdav-user',
				password: 'pa$$w0rd!',
			});
		}); // }}}

		it('webdav repository keeps advanced options', async () => { // {{{
			vol.fromJSON({
				'/globalStorage/extension/settings.yml': [
					'profile: main',
					'repository:',
					'  type: webdav',
					'  url: http://localhost:9988/webdav/server',
					'  username: webdav-user',
					'  password: pa$$w0rd!',
					'  authType: password',
					'',
				].join('\n'),
			});

			await Settings.load(context);

			await setSettingsPageData({
				repository: {
					type: RepositoryType.WEBDAV,
					url: 'http://localhost:9988/webdav/server',
					username: 'webdav-user',
					password: 'pa$$w0rd!',
				},
				resources: ['settings'],
			});

			expect(readSettingsFile().repository).to.eql({
				type: 'webdav',
				url: 'http://localhost:9988/webdav/server',
				username: 'webdav-user',
				password: 'pa$$w0rd!',
				authType: 'password',
			});
		}); // }}}

		it('unknown resources are filtered out', async () => { // {{{
			await setSettingsPageData({
				repository: {
					path: '/other',
					type: RepositoryType.FILE,
				},
				resources: ['settings', 'unknown'],
			});

			expect(getSettingsPageData().resources).to.eql(['settings']);
		}); // }}}
	}); // }}}

	describe('validation', () => { // {{{
		it('file repository requires a path', async () => { // {{{
			await expect(setSettingsPageData({
				repository: {
					type: RepositoryType.FILE,
				},
				resources: [],
			})).to.be.rejectedWith('A `file` repository requires a `path` property');
		}); // }}}

		it('git repository requires a path or an url', async () => { // {{{
			await expect(setSettingsPageData({
				repository: {
					type: RepositoryType.GIT,
				},
				resources: [],
			})).to.be.rejectedWith('A `git` repository requires a `path` or `url` property');
		}); // }}}

		it('rsync repository requires an url', async () => { // {{{
			await expect(setSettingsPageData({
				repository: {
					type: RepositoryType.RSYNC,
				},
				resources: [],
			})).to.be.rejectedWith('An `rsync` repository requires a `url` property');
		}); // }}}

		it('rsync repository rejects http(s) urls', async () => { // {{{
			await expect(setSettingsPageData({
				repository: {
					type: RepositoryType.RSYNC,
					url: 'https://example.com/settings',
				},
				resources: [],
			})).to.be.rejectedWith('An `rsync` repository cannot use an `http(s)://` URL');
		}); // }}}

		it('webdav repository requires an url', async () => { // {{{
			await expect(setSettingsPageData({
				repository: {
					type: RepositoryType.WEBDAV,
				},
				resources: [],
			})).to.be.rejectedWith('A `webdav` repository requires a `url` property');
		}); // }}}

		it('settings are not modified on error', async () => { // {{{
			await expect(setSettingsPageData({
				repository: {
					type: RepositoryType.GIT,
				},
				resources: ['tasks'],
			})).to.be.rejected;

			expect(readSettingsFile().repository).to.eql({
				path: '/repository',
				type: 'file',
			});
			expect(getSettingsPageData().resources).to.eql([
				'extensions',
				'keybindings',
				'profiles',
				'settings',
				'snippets',
				'uiState',
			]);
		}); // }}}
	}); // }}}

	describe('repository type detection', () => { // {{{
		it('rsync repository with a git ssh url is switched to git', async () => { // {{{
			await setSettingsPageData({
				repository: {
					type: RepositoryType.RSYNC,
					url: 'git@github.com:user/repo.git',
				},
				resources: [],
			});

			expect(readSettingsFile().repository).to.have.property('type', 'git');
		}); // }}}

		it('rsync repository with a git https url is switched to git', async () => { // {{{
			await setSettingsPageData({
				repository: {
					type: RepositoryType.RSYNC,
					url: 'https://github.com/user/repo.git',
				},
				resources: [],
			});

			expect(readSettingsFile().repository).to.have.property('type', 'git');
		}); // }}}

		it('rsync repository with a non-git url stays rsync', async () => { // {{{
			await setSettingsPageData({
				repository: {
					type: RepositoryType.RSYNC,
					url: 'user@host:~/settings',
				},
				resources: [],
			});

			expect(readSettingsFile().repository).to.have.property('type', 'rsync');
		}); // }}}
	}); // }}}

	describe('settings page view', () => { // {{{
		it('resolves the view and saves on message', async () => { // {{{
			const sentMessages: unknown[] = [];
			let onMessage: ((message: SettingsPageMessage) => Promise<void>) | undefined;

			const webview = {
				cspSource: 'vscode-webview://',
				html: '',
				onDidReceiveMessage: (callback: (message: SettingsPageMessage) => Promise<void>): void => {
					onMessage = callback;
				},
				postMessage: async (message: unknown): Promise<boolean> => {
					sentMessages.push(message);

					return true;
				},
			};

			const resolve = unsafeCast<(view: unknown) => void>(settingsPageViewProvider.resolveWebviewView);

			resolve({ webview });

			expect(webview.html).to.include('<!DOCTYPE html>');
			expect(webview.html).to.include('@keyframes sync-spin');
			expect(webview.html).to.include('actionDone');
			expect(webview.html).to.include('clearQuickActions');

			await onMessage?.({ command: 'ready' });

			expect(sentMessages).to.eql([{ command: 'state', data: getSettingsPageData() }]);

			await onMessage?.({
				command: 'save',
				data: {
					repository: {
						path: '/other',
						type: RepositoryType.FILE,
					},
					resources: ['settings'],
				},
			});

			expect(readSettingsFile()).to.eql({
				hostname: '',
				profile: 'main',
				repository: {
					path: '/other',
					type: 'file',
				},
			});
			expect(sentMessages).to.eql([
				{ command: 'state', data: { askBeforeRestart: false, crons: {}, repository: { path: '/repository', type: RepositoryType.FILE }, resources: ['extensions', 'keybindings', 'profiles', 'settings', 'snippets', 'uiState'] } },
				{ command: 'saved' },
			]);
		}); // }}}
	}); // }}}

	describe('askBeforeRestart', () => { // {{{
		it('defaults to false', () => { // {{{
			expect(getSettingsPageData().askBeforeRestart).to.eql(false);
		}); // }}}

		it('reads and persists the setting', async () => { // {{{
			await setSettingsPageData({
				askBeforeRestart: true,
				repository: {
					path: '/repository',
					type: RepositoryType.FILE,
				},
				resources: ['settings'],
			});

			expect(getSettingsPageData().askBeforeRestart).to.eql(true);
		}); // }}}
	}); // }}}

	describe('crons', () => { // {{{
		it('migrates legacy crons to sync', () => { // {{{
			vscode.setSettings({
				'syncSettings.crons': {
					upload: '0 * * * *',
				},
			});

			expect(getSettingsPageData().crons).to.eql({ sync: '0 * * * *' });
		}); // }}}

		it('set crons', async () => { // {{{
			await setSettingsPageData({
				crons: {
					sync: '0 */6 * * *',
				},
				repository: {
					path: '/other',
					type: RepositoryType.FILE,
				},
				resources: ['settings'],
			});

			expect(getSettingsPageData().crons).to.eql({
				sync: '0 */6 * * *',
			});
		}); // }}}

		it('invalid cron expression', async () => { // {{{
			await expect(setSettingsPageData({
				crons: {
					sync: 'every day',
				},
				repository: {
					type: RepositoryType.DUMMY,
				},
				resources: [],
			})).to.be.rejectedWith('The `sync` schedule must be a valid cron expression with 5 or 6 fields');
		}); // }}}
	}); // }}}

	describe('actions', () => { // {{{
		it('run upload', async () => { // {{{
			await handleSettingsPageMessage(undefined, { action: 'upload' });

			expect(vscode.executedCommands).to.include('syncSettings.upload');
		}); // }}}

		it('notifies when the action finishes', async () => { // {{{
			const sent: Array<{ action?: string; command?: string }> = [];
			const webview = unsafeCast<Parameters<typeof handleSettingsPageMessage>[0]>({
				postMessage: async (message: { action?: string; command?: string }) => {
					sent.push(message);
				},
			});

			await handleSettingsPageMessage(webview, { action: 'upload' });

			expect(vscode.executedCommands).to.include('syncSettings.upload');
			expect(sent).to.eql([{ action: 'upload', command: 'actionDone' }]);
		}); // }}}
	}); // }}}

	describe('branches', () => { // {{{
		it('lists branches for a missing local path', async () => { // {{{
			const sent: Array<{ branches?: string[]; command?: string; error?: string }> = [];
			const webview = unsafeCast<Parameters<typeof handleSettingsPageMessage>[0]>({
				postMessage: async (message: { branches?: string[]; command?: string; error?: string }) => {
					sent.push(message);
				},
			});

			await handleSettingsPageMessage(webview, { command: 'listBranches', path: '/definitely-not-a-repo' });

			expect(sent).to.have.lengthOf(1);
			expect(sent[0].command).to.eql('branches');
			expect(sent[0].branches).to.eql([]);
			expect(sent[0].error).to.include('does not exist');
		}); // }}}
	}); // }}}

	describe('review', () => { // {{{
		const changedSettings = JSON.stringify({ syncSettingsPreviewChanged: true });

		function seedSnapshot(): void {
			vol.fromJSON({
				'/tmp/.keep': '',
				'/repository/profiles/main/.sync.yml': dotsyncFxt.yml.empty,
				'/repository/profiles/main/data/extensions.yml': extensionsFxt.yml.empty,
				'/repository/profiles/main/data/settings.json': userSettingsFxt.json.basics,
				'/user/settings.json': changedSettings,
			});
		}

		it('shows changes in a modal and uploads on Upload', async () => { // {{{
			seedSnapshot();

			const sent: string[] = [];

			stubInformationMessage('Upload', sent);
			await review();

			expect(sent[0]).to.include('settings.json');
			expect(sent[0]).to.include('syncSettingsPreviewChanged');
			expect(vol.readFileSync('/repository/profiles/main/data/settings.json', 'utf8')).to.include('syncSettingsPreviewChanged');
		}); // }}}

		it('opens the full diff view on View differences', async () => { // {{{
			seedSnapshot();

			const sent: string[] = [];

			stubInformationMessage('View differences', sent);
			await review();

			expect(sent[0]).to.include('syncSettingsPreviewChanged');
			expect(vscode.executedCommands).to.include('syncSettings.viewDifferences');
		}); // }}}

		it('does nothing when nothing changed', async () => { // {{{
			vol.fromJSON({
				'/tmp/.keep': '',
				'/user/settings.json': userSettingsFxt.json.basics,
			});

			const repository = await RepositoryFactory.get();

			await repository.upload();

			const sent: string[] = [];

			stubInformationMessage('Upload', sent);
			await review();

			expect(sent).to.eql([]);
		}); // }}}
	}); // }}}
});
