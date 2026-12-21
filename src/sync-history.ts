import fse from 'fs-extra';
import { type ExtensionContext, Uri } from 'vscode';

import { exists } from './utils/exists.js';
import { Logger } from './utils/logger.js';
import { unsafeCast } from './utils/unsafe-cast.js';

export type SyncAction = 'download' | 'upload';

export type SyncHistoryEntry = {
	action: SyncAction;
	date: string;
	durationMs: number;
	message?: string;
	repository: string;
	resources: string[];
	status: 'error' | 'success';
};

export type SyncHistoryInput = Omit<SyncHistoryEntry, 'date'>;

const $maxEntries = 100;

let $entries: SyncHistoryEntry[] | undefined;
let $historyUri: Uri | undefined;

export async function loadSyncHistory(context: ExtensionContext): Promise<void> { // {{{
	$historyUri = Uri.joinPath(context.globalStorageUri, 'sync-history.json');
	$entries = await readEntries();
} // }}}

export function getSyncHistory(): SyncHistoryEntry[] { // {{{
	return $entries ? [...$entries] : [];
} // }}}

export function getLastSync(): SyncHistoryEntry | undefined { // {{{
	return $entries?.[0];
} // }}}

export async function recordSync(input: SyncHistoryInput): Promise<void> { // {{{
	try {
		$entries ??= [];
		$entries.unshift({ ...input, date: new Date().toISOString() });
		$entries = $entries.slice(0, $maxEntries);

		await persist();
	}
	catch(error: unknown) {
		Logger.error(error);
	}
} // }}}

export async function clearSyncHistory(): Promise<void> { // {{{
	try {
		$entries = [];

		await persist();
	}
	catch(error: unknown) {
		Logger.error(error);
	}
} // }}}

async function persist(): Promise<void> { // {{{
	if(!$historyUri) {
		return;
	}

	await fse.ensureDir(Uri.joinPath($historyUri, '..').fsPath);

	await fse.writeFile($historyUri.fsPath, JSON.stringify($entries ?? [], null, '\t'), {
		encoding: 'utf8',
		mode: 0o600,
	});
} // }}}

async function readEntries(): Promise<SyncHistoryEntry[]> { // {{{
	if(!$historyUri || !await exists($historyUri.fsPath)) {
		return [];
	}

	try {
		const parsed = unsafeCast<unknown>(JSON.parse(await fse.readFile($historyUri.fsPath, 'utf8')));

		return Array.isArray(parsed) ? unsafeCast<SyncHistoryEntry[]>(parsed) : [];
	}
	catch {
		return [];
	}
} // }}}
