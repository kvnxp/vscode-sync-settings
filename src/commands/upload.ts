import vscode, { window } from 'vscode';

import { RepositoryFactory } from '../repository-factory.js';
import { Hook } from '../settings.js';
import { recordSync } from '../sync-history.js';
import { EXTENSION_NAME } from '../utils/constants.js';
import { Logger } from '../utils/logger.js';
import { refreshLastSync } from './open-settings-page.js';
import { runSync } from './run-sync.js';

export async function upload(): Promise<void> {
	if(await RepositoryFactory.isDummy()) {
		return;
	}

	const config = vscode.workspace.getConfiguration('syncSettings');
	const confirmSync = config.get<boolean>('confirmSync') ?? false;
	const openOutputOnActivity = config.get<boolean>('openOutputOnActivity') ?? false;
	const showFinishAlert = config.get<boolean>('showFinishAlert') ?? true;

	if(confirmSync) {
		const result = await window.showInformationMessage(
			`Source: ${EXTENSION_NAME}\n\nDo you want to upload your settings (user -> repository)?`,
			{
				modal: true,
			},
			'Yes',
		);

		if(!result) {
			return;
		}
	}

	if(openOutputOnActivity) {
		Logger.show();
	}

	const resources = config.get<string[]>('resources') ?? [];
	const startedAt = Date.now();
	let repositoryType = 'unknown';

	try {
		const repository = await RepositoryFactory.get();

		repositoryType = repository.type;

		await repository.runHook(Hook.PreUpload);

		if(await runSync('upload', repository, resources)) {
			await repository.runHook(Hook.PostUpload);

			if(showFinishAlert) {
				// don't await the notification: the command must finish when the sync finishes, not when the toast is dismissed
				void window.showInformationMessage('Your settings have been uploaded (user -> repository)');
			}
		}
	}
	catch(error: unknown) {
		await recordSync({
			action: 'upload',
			durationMs: Date.now() - startedAt,
			message: error instanceof Error ? error.message : String(error),
			repository: repositoryType,
			resources,
			status: 'error',
		});
		await refreshLastSync();

		Logger.error(error);
	}
}
