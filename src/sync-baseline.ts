import path from 'path';
import fse from 'fs-extra';
import { Uri } from 'vscode';

import { Settings } from './settings.js';
import { exists } from './utils/exists.js';
import { hashDirectory } from './utils/hash-directory.js';
import { Logger } from './utils/logger.js';
import { unsafeCast } from './utils/unsafe-cast.js';

import type { BaselineHashes } from './utils/sync-decision.js';

export { changedPaths, decideSyncAction, hashesEqual, type BaselineHashes, type SyncDecision } from './utils/sync-decision.js';

export async function loadBaselineHashes(): Promise<BaselineHashes | undefined> { // {{{
	try {
		const uri = Uri.joinPath(Settings.get().globalStorageUri, 'sync-baseline.json');

		if(!await exists(uri.fsPath)) {
			return undefined;
		}

		return unsafeCast<BaselineHashes>(JSON.parse(await fse.readFile(uri.fsPath, 'utf8')));
	}
	catch(error: unknown) {
		Logger.error(error);

		return undefined;
	}
} // }}}

export async function saveBaselineHashes(hashes: BaselineHashes): Promise<void> { // {{{
	try {
		const uri = Uri.joinPath(Settings.get().globalStorageUri, 'sync-baseline.json');
		const sorted: BaselineHashes = {};

		for(const key of Object.keys(hashes).sort()) {
			sorted[key] = hashes[key];
		}

		await fse.ensureDir(Uri.joinPath(uri, '..').fsPath);
		await fse.writeFile(uri.fsPath, JSON.stringify(sorted, null, '\t'), {
			encoding: 'utf8',
			mode: 0o600,
		});
	}
	catch(error: unknown) {
		Logger.error(error);
	}
} // }}}

export async function saveBaselineForProfile(rootPath: string, profile: string): Promise<void> { // {{{
	try {
		if(!profile) {
			return;
		}

		const dataPath = path.join(rootPath, 'profiles', profile, 'data');

		if(await exists(dataPath)) {
			await saveBaselineHashes(await hashDirectory(dataPath));
		}
	}
	catch(error: unknown) {
		Logger.error(error);
	}
} // }}}
