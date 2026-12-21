import type vscode from 'vscode';

import { getSettingsPageHtml, handleSettingsPageMessage, registerSettingsPageWebview, type SettingsPageMessage } from './commands/open-settings-page.js';

export const settingsPageViewProvider: vscode.WebviewViewProvider = {
	resolveWebviewView(view: vscode.WebviewView): void {
		// scripts are disabled by default in webview views
		view.webview.options = { enableScripts: true };
		view.webview.html = getSettingsPageHtml(view.webview);

		registerSettingsPageWebview(view.webview);

		view.onDidDispose?.(() => {
			registerSettingsPageWebview(undefined);
		});

		view.webview.onDidReceiveMessage(async (message: SettingsPageMessage) => {
			await handleSettingsPageMessage(view.webview, message);
		});
	},
};
