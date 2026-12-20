import type vscode from 'vscode';

import { getSettingsPageHtml, handleSettingsPageMessage, type SettingsPageMessage } from './commands/open-settings-page.js';

export const settingsPageViewProvider: vscode.WebviewViewProvider = {
	resolveWebviewView(view: vscode.WebviewView): void {
		// scripts are disabled by default in webview views
		view.webview.options = { enableScripts: true };
		view.webview.html = getSettingsPageHtml(view.webview);

		view.webview.onDidReceiveMessage(async (message: SettingsPageMessage) => {
			await handleSettingsPageMessage(view.webview, message);
		});
	},
};
