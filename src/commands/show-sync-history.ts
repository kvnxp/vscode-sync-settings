import { randomBytes } from 'crypto';
import vscode, { window } from 'vscode';

import { clearSyncHistory, getSyncHistory, type SyncHistoryEntry } from '../sync-history.js';
import { EXTENSION_NAME } from '../utils/constants.js';
import { refreshLastSync } from './open-settings-page.js';

let $panel: vscode.WebviewPanel | undefined;

export async function showSyncHistory(): Promise<void> { // {{{
	if(!$panel) {
		$panel = vscode.window.createWebviewPanel(
			'syncSettings.syncHistory',
			'Sync History',
			vscode.ViewColumn.One,
			{
				enableScripts: true,
			},
		);

		$panel.onDidDispose(() => {
			$panel = undefined;
		});

		$panel.webview.onDidReceiveMessage(async (message: { command?: string }) => {
			if(message.command === 'clear') {
				const result = await window.showWarningMessage('Clear the synchronization history?', {
					modal: true,
				}, 'Clear');

				if(result === 'Clear') {
					await clearSyncHistory();
					render();
					await refreshLastSync();
				}
			}
		});
	}
	else {
		$panel.reveal(vscode.ViewColumn.One);
	}

	render();
} // }}}

function render(): void { // {{{
	if($panel) {
		$panel.webview.html = getSyncHistoryHtml($panel.webview, getSyncHistory());
	}
} // }}}

const REPOSITORY_LABELS: Record<string, string> = {
	dummy: 'None (dummy)',
	file: 'Local directory',
	git: 'Git repository',
	rsync: 'Remote directory (rsync)',
	webdav: 'WebDAV',
};

const RESOURCE_LABELS: Record<string, string> = {
	extensions: 'Extensions',
	keybindings: 'Keybindings',
	mcp: 'MCP servers',
	profiles: 'Profiles',
	'profile-associations': 'Profile associations',
	settings: 'Settings',
	snippets: 'Snippets',
	tasks: 'Tasks',
	uiState: 'UI state',
};

function escapeHtml(value: string): string {
	return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

function formatDate(value: string): string {
	const date = new Date(value);

	return Number.isNaN(date.getTime())
		? value
		: new Intl.DateTimeFormat(undefined, {
			dateStyle: 'medium',
			timeStyle: 'short',
		}).format(date);
}

function formatDuration(durationMs: number): string {
	return durationMs < 1000 ? `${durationMs} ms` : `${(durationMs / 1000).toFixed(1)} s`;
}

function label(labels: Record<string, string>, value: string): string {
	return labels[value] ?? value;
}

export function getSyncHistoryHtml(webview: vscode.Webview, entries: SyncHistoryEntry[]): string { // {{{
	const nonce = randomBytes(16).toString('hex');
	const rows = entries.map((entry) => {
		const result = entry.status === 'success' ? 'Success' : 'Failed';
		const detail = entry.message ? `<div class="detail">${escapeHtml(entry.message)}</div>` : '';
		const resources = entry.resources.length > 0 ? entry.resources.map((resource) => escapeHtml(label(RESOURCE_LABELS, resource))).join(', ') : '—';

		return `<tr>
			<td><time datetime="${escapeHtml(entry.date)}">${escapeHtml(formatDate(entry.date))}</time></td>
			<td><span class="badge ${entry.action}">${entry.action === 'upload' ? 'Upload' : 'Download'}</span></td>
			<td><span class="result ${entry.status}">${result}</span>${detail}</td>
			<td>${escapeHtml(label(REPOSITORY_LABELS, entry.repository))}</td>
			<td>${resources}</td>
			<td>${formatDuration(entry.durationMs)}</td>
		</tr>`;
	}).join('\n');

	const body = entries.length > 0
		? `<div class="table-wrap">
			<table>
				<caption class="sr-only">Synchronization history, most recent first</caption>
				<thead>
					<tr>
						<th scope="col">Date</th>
						<th scope="col">Action</th>
						<th scope="col">Result</th>
						<th scope="col">Repository</th>
						<th scope="col">Resources</th>
						<th scope="col">Duration</th>
					</tr>
				</thead>
				<tbody>
					${rows}
				</tbody>
			</table>
		</div>`
		: `<div class="empty">
			<svg width="32" height="32" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="6.5"/><path d="M8 4.5V8l2.5 1.5"/></svg>
			<p class="empty-title">No synchronizations yet</p>
			<p class="empty-text">Run an upload or download, and it will be recorded here.</p>
		</div>`;

	const clearButton = entries.length > 0 ? '<button type="button" id="clear">Clear history</button>' : '';

	return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<title>${EXTENSION_NAME} — Sync History</title>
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
			max-width: 64rem;
			padding: 20px 16px 32px;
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
			align-items: flex-start;
			display: flex;
			flex-wrap: wrap;
			gap: 12px 16px;
			justify-content: space-between;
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
		}

		button {
			background: var(--vscode-button-secondaryBackground);
			border: 1px solid var(--vscode-button-border, transparent);
			border-radius: 4px;
			color: var(--vscode-button-secondaryForeground);
			cursor: pointer;
			font: inherit;
			padding: 6px 14px;
		}

		button:hover {
			background: var(--vscode-button-secondaryHoverBackground);
		}

		button:focus-visible {
			outline: 1px solid var(--vscode-focusBorder);
			outline-offset: 1px;
		}

		.table-wrap {
			border: 1px solid var(--vscode-editorWidget-border, var(--vscode-panel-border));
			border-radius: 8px;
			overflow-x: auto;
		}

		table {
			border-collapse: collapse;
			min-width: 44rem;
			width: 100%;
		}

		th {
			color: var(--vscode-descriptionForeground);
			font-size: 0.85em;
			font-weight: 600;
			letter-spacing: 0.04em;
			text-align: left;
			text-transform: uppercase;
		}

		th,
		td {
			padding: 10px 14px;
			vertical-align: top;
		}

		tbody tr {
			border-top: 1px solid var(--vscode-editorWidget-border, var(--vscode-panel-border));
		}

		tbody tr:hover {
			background: var(--vscode-list-hoverBackground);
		}

		.badge {
			border-radius: 999px;
			display: inline-block;
			font-size: 0.9em;
			font-weight: 600;
			padding: 2px 10px;
			white-space: nowrap;
		}

		.badge.upload {
			background: var(--vscode-button-background);
			color: var(--vscode-button-foreground);
		}

		.badge.download {
			background: var(--vscode-button-secondaryBackground);
			border: 1px solid var(--vscode-button-border, var(--vscode-editorWidget-border));
			color: var(--vscode-button-secondaryForeground);
		}

		.result.success {
			color: var(--vscode-charts-green, var(--vscode-foreground));
			font-weight: 600;
		}

		.result.error {
			color: var(--vscode-errorForeground);
			font-weight: 600;
		}

		.detail {
			color: var(--vscode-descriptionForeground);
			font-size: 0.9em;
			margin-top: 2px;
			word-break: break-word;
		}

		.empty {
			border: 1px dashed var(--vscode-editorWidget-border, var(--vscode-panel-border));
			border-radius: 8px;
			color: var(--vscode-descriptionForeground);
			padding: 40px 20px;
			text-align: center;
		}

		.empty svg {
			margin-bottom: 12px;
		}

		.empty-title {
			color: var(--vscode-foreground);
			font-size: 1.1em;
			font-weight: 600;
			margin: 0 0 4px;
		}

		.empty-text {
			margin: 0;
		}
	</style>
</head>
<body>
	<main>
		<header class="page-header">
			<div>
				<h1>Sync History</h1>
				<p class="subtitle">${entries.length > 0 ? `${entries.length} most recent synchronization${entries.length === 1 ? '' : 's'}` : 'Every upload and download you run is recorded here.'}</p>
			</div>
			${clearButton}
		</header>

		${body}
	</main>

	<script nonce="${nonce}">
		const api = acquireVsCodeApi();
		const clearButton = document.getElementById('clear');

		if(clearButton) {
			clearButton.addEventListener('click', () => api.postMessage({ command: 'clear' }));
		}
	</script>
</body>
</html>`;
} // }}}
