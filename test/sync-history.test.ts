import { expect } from 'chai';
import { vol } from 'memfs';

import { context } from './mocks/context.js';
import * as vscode from './mocks/vscode.js';
import { clearSyncHistory, getLastSync, getSettingsPageData, getSyncHistory, getSyncHistoryHtml, handleSettingsPageMessage, loadSyncHistory, recordSync, RepositoryFactory, runSync, Settings } from './rewires/settings-page.js';
import { fixtures } from './utils/fixtures.js';
import { unsafeCast } from '../src/utils/unsafe-cast.js';

const $historyPath = '/globalStorage/extension/sync-history.json';

function fakeWebview(): Parameters<typeof getSyncHistoryHtml>[0] {
	return unsafeCast<Parameters<typeof getSyncHistoryHtml>[0]>({ cspSource: 'vscode-webview://' });
}

type FakeSync = () => Promise<boolean>;

function fakeRepository(overrides: Partial<Record<'download' | 'forceDownload' | 'forceUpload' | 'upload', FakeSync>>): Parameters<typeof runSync>[1] {
	return unsafeCast<Parameters<typeof runSync>[1]>({
		download: async () => false,
		forceDownload: async () => false,
		forceUpload: async () => false,
		type: 'git',
		upload: async () => false,
		...overrides,
	});
}

function stubWarningMessage(choice: string | undefined): void {
	unsafeCast<{ showWarningMessage: () => Promise<string | undefined> }>(vscode.vscode.window).showWarningMessage = async () => choice;
}

describe('sync history', () => {
	const settingsFxt = fixtures('settings');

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

	it('empty by default', () => { // {{{
		expect(getSyncHistory()).to.eql([]);
		expect(getLastSync()).to.eql(undefined);
		expect(getSettingsPageData().lastSync).to.eql(undefined);
	}); // }}}

	it('records newest first and persists them', async () => { // {{{
		await recordSync({
			action: 'upload',
			durationMs: 120,
			repository: 'git',
			resources: ['settings', 'extensions'],
			status: 'success',
		});
		await recordSync({
			action: 'download',
			durationMs: 40,
			message: 'boom <x>',
			repository: 'git',
			resources: ['settings'],
			status: 'error',
		});

		const history = getSyncHistory();

		expect(history).to.have.lengthOf(2);
		expect(history[0]).to.include({
			action: 'download',
			message: 'boom <x>',
			status: 'error',
		});
		expect(history[1]).to.include({
			action: 'upload',
			repository: 'git',
			status: 'success',
		});
		expect(getLastSync()).to.eql(history[0]);
		expect(getSettingsPageData().lastSync).to.eql(history[0]);
		expect(JSON.parse(String(vol.readFileSync($historyPath, 'utf8')))).to.have.lengthOf(2);

		await loadSyncHistory(context);

		expect(getSyncHistory()).to.have.lengthOf(2);
	}); // }}}

	it('keeps at most 100 entries', async () => { // {{{
		for(let index = 0; index < 105; index += 1) {
			await recordSync({
				action: 'upload',
				durationMs: index,
				repository: 'file',
				resources: [],
				status: 'success',
			});
		}

		expect(getSyncHistory()).to.have.lengthOf(100);
		expect(getLastSync()?.durationMs).to.eql(104);
	}); // }}}

	it('clears the history', async () => { // {{{
		await recordSync({
			action: 'upload',
			durationMs: 1,
			repository: 'git',
			resources: [],
			status: 'success',
		});
		await clearSyncHistory();

		expect(getSyncHistory()).to.eql([]);
		expect(getLastSync()).to.eql(undefined);
		expect(getSettingsPageData().lastSync).to.eql(undefined);
		expect(JSON.parse(String(vol.readFileSync($historyPath, 'utf8')))).to.eql([]);
	}); // }}}

	it('renders the history page with escaped entries', async () => { // {{{
		await recordSync({
			action: 'download',
			durationMs: 40,
			message: 'boom <x>',
			repository: 'git',
			resources: ['settings'],
			status: 'error',
		});

		const entry = getLastSync()!;
		const html = getSyncHistoryHtml(fakeWebview(), [entry]);

		expect(html).to.include('Download');
		expect(html).to.include('Failed');
		expect(html).to.include('Git repository');
		expect(html).to.include('boom &lt;x&gt;');
		expect(html).to.not.include('boom <x>');
	}); // }}}

	it('renders an empty state', () => { // {{{
		const html = getSyncHistoryHtml(fakeWebview(), []);

		expect(html).to.include('No synchronizations yet');
	}); // }}}

	it('opens the history from the settings page', async () => { // {{{
		await handleSettingsPageMessage(undefined, { action: 'showSyncHistory' });

		expect(vscode.executedCommands).to.include('syncSettings.showSyncHistory');
	}); // }}}

	it('records a failed attempt and stops when the recovery prompt is cancelled', async () => { // {{{
		stubWarningMessage(undefined);

		const result = await runSync('upload', fakeRepository({
			upload: async () => {
				throw new Error('pull failed');
			},
		}), ['settings']);

		expect(result).to.eql(false);
		expect(getLastSync()).to.include({
			action: 'upload',
			message: 'pull failed',
			status: 'error',
		});
	}); // }}}

	it('forces the sync when the user picks Force upload', async () => { // {{{
		stubWarningMessage('Force upload');

		const result = await runSync('upload', fakeRepository({
			forceUpload: async () => true,
		}), []);

		expect(result).to.eql(true);

		const history = getSyncHistory();

		expect(history).to.have.lengthOf(2);
		expect(history[0]).to.include({
			action: 'upload',
			status: 'success',
		});
		expect(history[0].message).to.include('Forced upload');
		expect(history[1]).to.include({
			message: 'The upload did not complete',
			status: 'error',
		});
	}); // }}}
});
