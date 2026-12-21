import vscode, { window } from 'vscode';

import type { Repository } from '../repository.js';
import { FileRepository } from '../repositories/file.js';
import { recordSync, type SyncAction } from '../sync-history.js';
import { saveBaselineFromDirectory } from '../sync-baseline.js';
import { Logger } from '../utils/logger.js';
import { refreshLastSync } from './open-settings-page.js';

export async function runSync(action: SyncAction, repository: Repository, resources: string[]): Promise<boolean> { // {{{
	const attempt = async (force: boolean): Promise<boolean> => {
		const startedAt = Date.now();

		try {
			const success = force
				? action === 'upload' ? await repository.forceUpload() : await repository.forceDownload()
				: action === 'upload' ? await repository.upload() : await repository.download();
			const message = success
				? force ? `Forced ${action} (pull skipped)` : undefined
				: force ? `Forced ${action} failed` : `The ${action} did not complete`;

			await recordSync({
				action,
				durationMs: Date.now() - startedAt,
				...(message ? { message } : {}),
				repository: repository.type,
				resources,
				status: success ? 'success' : 'error',
			});
			await refreshLastSync();

			if(success && repository instanceof FileRepository) {
				// the repository snapshot now matches the editor on both sides, so it becomes the smart-sync baseline
				await saveBaselineFromDirectory(repository.getProfileDataPath());
			}

			return success;
		}
		catch(error: unknown) {
			await recordSync({
				action,
				durationMs: Date.now() - startedAt,
				message: force
					? `Forced ${action} failed: ${error instanceof Error ? error.message : String(error)}`
					: error instanceof Error ? error.message : String(error),
				repository: repository.type,
				resources,
				status: 'error',
			});
			await refreshLastSync();

			Logger.error(error);

			return false;
		}
	};

	if(await attempt(false)) {
		return true;
	}

	const choice = await askRecovery(action);

	if(choice === 'force') {
		return attempt(true);
	}

	if(choice === 'retry') {
		return attempt(false);
	}

	if(choice === 'settings') {
		await vscode.commands.executeCommand('syncSettings.openSettingsPage');
	}

	return false;
} // }}}

async function askRecovery(action: SyncAction): Promise<'force' | 'retry' | 'settings' | undefined> { // {{{
	const forceTitle = action === 'upload' ? 'Force upload' : 'Force download';
	const detail = action === 'upload'
		? 'Upload this machine\'s settings without pulling first. The remote branch will be overwritten with the local state.'
		: 'Discard the temporary repository clone and download the branch again from scratch. Your local settings will be overwritten.';
	const choice = await window.showWarningMessage(
		`Sync Settings: the ${action} could not be completed.`,
		{
			detail,
			modal: true,
		},
		'Retry',
		forceTitle,
		'Change branch',
	);

	if(choice === forceTitle) {
		return 'force';
	}

	if(choice === 'Retry') {
		return 'retry';
	}

	if(choice === 'Change branch') {
		return 'settings';
	}

	return undefined;
} // }}}
