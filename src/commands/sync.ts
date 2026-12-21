import os from 'os';
import path from 'path';
import fse from 'fs-extra';
import vscode from 'vscode';

import { download } from './download.js';
import { upload } from './upload.js';
import { FileRepository } from '../repositories/file.js';
import { RepositoryFactory } from '../repository-factory.js';
import { changedPaths, decideSyncAction, loadBaselineHashes, saveBaselineHashes } from '../sync-baseline.js';
import { Settings } from '../settings.js';
import { EXTENSION_NAME } from '../utils/constants.js';
import { copyProfile } from '../utils/copy-profile.js';
import { hashDirectory } from '../utils/hash-directory.js';
import { Logger } from '../utils/logger.js';

export async function sync(): Promise<void> { // {{{
	if(await RepositoryFactory.isDummy()) {
		return;
	}

	const oldRepository = await RepositoryFactory.get();

	if(!(oldRepository instanceof FileRepository)) {
		Logger.error('Smart sync is only available for file or git repositories');

		return;
	}

	if(!await oldRepository.pull()) {
		Logger.error('Cannot pull the latest settings, smart sync aborted');

		return;
	}

	const temporaryDir = await fse.mkdtemp(path.join(os.tmpdir(), 'sync-settings-'));

	try {
		const settings = Settings.get();
		const newRepository = new FileRepository(settings, temporaryDir);

		await newRepository.setProfile(oldRepository.profile);
		await copyProfile(null, path.join(settings.globalStorageUri.fsPath, 'repository', 'profiles'), path.join(temporaryDir, 'profiles'), newRepository);
		await newRepository.upload();

		const localHashes = await hashDirectory(newRepository.getProfileDataPath());
		const remoteHashes = await hashDirectory(oldRepository.getProfileDataPath());
		const baseline = await loadBaselineHashes();
		const decision = decideSyncAction(baseline, localHashes, remoteHashes);

		switch(decision) {
			case 'none': {
				await saveBaselineHashes(localHashes);
				Logger.info('Smart sync: local and remote settings are in sync');

				break;
			}
			case 'upload': {
				await upload();

				break;
			}
			case 'download': {
				await download();

				break;
			}
			default: {
				const choice = await askConflict(baseline, localHashes, remoteHashes);

				if(choice === 'download') {
					await download();
				}
				else if(choice === 'upload') {
					await upload();
				}
				else {
					Logger.info('Smart sync: conflict detected, no action taken');
				}
			}
		}
	}
	finally {
		await fse.remove(temporaryDir);
	}
} // }}}

async function askConflict(baseline: Awaited<ReturnType<typeof loadBaselineHashes>>, local: Record<string, string>, remote: Record<string, string>): Promise<'download' | 'upload' | undefined> { // {{{
	const localChanges = baseline ? changedPaths(baseline, local) : changedPaths(remote, local);
	const remoteChanges = baseline ? changedPaths(baseline, remote) : changedPaths(local, remote);
	const summarize = (changes: string[]): string => (changes.length === 0
		? 'none'
		: changes.slice(0, 10).join(', ') + (changes.length > 10 ? `, … and ${changes.length - 10} more` : ''));
	const choice = await vscode.window.showWarningMessage(
		`Source: ${EXTENSION_NAME}\n\nBoth your local settings and the remote branch changed since the last synchronization.`,
		{
			detail: `Local changes: ${summarize(localChanges)}\nRemote changes: ${summarize(remoteChanges)}\n\nDownload overwrites your local settings with the remote ones. Upload overwrites the remote branch with your local settings.`,
			modal: true,
		},
		'Download (keep remote)',
		'Upload (force local)',
		'Cancel',
	);

	if(choice === 'Download (keep remote)') {
		return 'download';
	}

	if(choice === 'Upload (force local)') {
		return 'upload';
	}

	return undefined;
} // }}}
