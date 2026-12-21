import os from 'os';
import path from 'path';
import rewiremock from 'rewiremock';

import { fs } from '../mocks/fs.js';
import { process, vscode } from '../mocks/vscode.js';

rewiremock('fs').with(fs);
rewiremock(path.join('fs', 'promises')).with(fs.promises);
rewiremock('vscode').with(vscode);
rewiremock('process').with(process);

rewiremock(path.join('.', 'get-editor-storage.js')).with({
	getEditorStorage: async () => '/.vscode',
});

rewiremock(path.join('..', 'utils', 'get-extension-data-uri.js')).with({
	getExtensionDataUri: async () => '/.vscode/extensions',
});

rewiremock(path.join('..', 'utils', 'get-user-data-path.js')).with({
	getUserDataPath: () => '/user',
});

rewiremock('os').with({
	...os,
	homedir: () => '/home',
	tmpdir: () => '/tmp',
});

rewiremock.enable();

// the settings module must be required before the command module so both share the same instance under rewiremock
import { Settings } from '../../src/settings.js';
import { clearSyncHistory, getLastSync, getSyncHistory, loadSyncHistory, recordSync, type SyncHistoryEntry } from '../../src/sync-history.js';
import { getSettingsPageData, handleSettingsPageMessage, setSettingsPageData, type SettingsPageMessage } from '../../src/commands/open-settings-page.js';
import { getSyncHistoryHtml } from '../../src/commands/show-sync-history.js';
import { runSync } from '../../src/commands/run-sync.js';
import { review } from '../../src/commands/review.js';
import { getGitBranches, parseLsRemote } from '../../src/utils/get-git-branches.js';
import { hashDirectory } from '../../src/utils/hash-directory.js';
import { RepositoryFactory } from '../../src/repository-factory.js';
import { RepositoryType } from '../../src/repository-type.js';
import { settingsPageViewProvider } from '../../src/settings-page-view.js';

rewiremock.disable();

export {
	clearSyncHistory,
	getLastSync,
	getSettingsPageData,
	getSyncHistory,
	getSyncHistoryHtml,
	getGitBranches,
	hashDirectory,
	handleSettingsPageMessage,
	loadSyncHistory,
	recordSync,
	parseLsRemote,
	RepositoryFactory,
	review,
	runSync,
	RepositoryType,
	setSettingsPageData,
	Settings,
	type SettingsPageMessage,
	type SyncHistoryEntry,
	settingsPageViewProvider,
};
