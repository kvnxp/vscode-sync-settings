import vscode, { window } from 'vscode';

import { RepositoryFactory } from '../repository-factory.js';
import { Hook } from '../settings.js';
import { recordSync } from '../sync-history.js';
import { EXTENSION_NAME } from '../utils/constants.js';
import { Logger } from '../utils/logger.js';
import { refreshLastSync } from './open-settings-page.js';
import { runSync } from './run-sync.js';

export async function download(): Promise<void> {
	if(await RepositoryFactory.isDummy()) {
		return;
	}

	const config = vscode.workspace.getConfiguration('syncSettings');
	const confirmSync = config.get<boolean>('confirmSync') ?? false;
	const openOutputOnActivity = config.get<boolean>('openOutputOnActivity') ?? false;
	const showFinishAlert = config.get<boolean>('showFinishAlert') ?? true;

	if(confirmSync) {
		const result = await window.showInformationMessage(
			`Source: ${EXTENSION_NAME}\n\nDo you want to download your settings (repository -> user)?`,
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

		await repository.runHook(Hook.PreDownload);

		if(await runSync('download', repository, resources)) {
			await repository.runHook(Hook.PostDownload);

			if(showFinishAlert) {
				// don't await the notification: the command must finish when the sync finishes, not when the toast is dismissed
				void window.showInformationMessage('Your settings have been downloaded (repository -> user)');
			}
		}
	}
	catch(error: unknown) {
		await recordSync({
			action: 'download',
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
