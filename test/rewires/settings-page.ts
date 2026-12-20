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
});

rewiremock.enable();

// the settings module must be required before the command module so both share the same instance under rewiremock
import { Settings } from '../../src/settings.js';
import { getSettingsPageData, handleSettingsPageMessage, setSettingsPageData, type SettingsPageMessage } from '../../src/commands/open-settings-page.js';
import { RepositoryFactory } from '../../src/repository-factory.js';
import { RepositoryType } from '../../src/repository-type.js';
import { settingsPageViewProvider } from '../../src/settings-page-view.js';

rewiremock.disable();

export {
	getSettingsPageData,
	handleSettingsPageMessage,
	RepositoryFactory,
	RepositoryType,
	setSettingsPageData,
	Settings,
	type SettingsPageMessage,
	settingsPageViewProvider,
};
