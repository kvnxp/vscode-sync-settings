import chai, { expect } from 'chai';
import chaiAsPromised from 'chai-as-promised';
import { vol } from 'memfs';
import yaml from 'yaml';

import { context } from './mocks/context.js';
import * as vscode from './mocks/vscode.js';
import { getSettingsPageData, RepositoryFactory, RepositoryType, setSettingsPageData, Settings } from './rewires/settings-page.js';
import { fixtures } from './utils/fixtures.js';
import { unsafeCast } from '../src/utils/unsafe-cast.js';

chai.use(chaiAsPromised);

function readSettingsFile(): Record<string, unknown> {
	return unsafeCast<Record<string, unknown>>(yaml.parse(String(vol.readFileSync('/globalStorage/extension/settings.yml', 'utf8'))));
}

describe('settings page', () => {
	const settingsFxt = fixtures('settings');

	beforeEach(async () => { // {{{
		vol.reset();
		vscode.reset();

		vol.fromJSON({
			'/globalStorage/extension/settings.yml': settingsFxt.yml.default,
		});

		await RepositoryFactory.reset();
		await Settings.load(context);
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
				'settings',
				'snippets',
				'uiState',
			]);
		}); // }}}
	}); // }}}
});
