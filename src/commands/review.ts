import os from 'os';
import path from 'path';
import fse from 'fs-extra';
import vscode, { Uri } from 'vscode';

import { upload } from './upload.js';
import { FileRepository } from '../repositories/file.js';
import { RepositoryFactory } from '../repository-factory.js';
import { Resource } from '../repository.js';
import { Settings } from '../settings.js';
import { EXTENSION_NAME } from '../utils/constants.js';
import { copyProfile } from '../utils/copy-profile.js';
import { getTextDiff } from '../utils/get-text-diff.js';
import { Logger } from '../utils/logger.js';

export async function review(): Promise<void> {
	if(await RepositoryFactory.isDummy()) {
		return;
	}

	const oldRepository = await RepositoryFactory.get();

	if(oldRepository instanceof FileRepository) {
		const pulled = await oldRepository.pull();
		if(!pulled) {
			Logger.error('Cannot pull the latest settings');

			return;
		}

		const temporaryDir = await fse.mkdtemp(path.join(os.tmpdir(), 'sync-settings-'));
		const settings = Settings.get();
		const newRepository = new FileRepository(settings, temporaryDir);

		await newRepository.setProfile(oldRepository.profile);

		await copyProfile(null, path.join(settings.globalStorageUri.fsPath, 'repository', 'profiles'), path.join(temporaryDir, 'profiles'), newRepository);

		await newRepository.upload();

		const config = vscode.workspace.getConfiguration('syncSettings');
		const resources = config.get<string[]>('resources') ?? [Resource.Extensions, Resource.Keybindings, Resource.Profiles, Resource.Settings, Resource.Snippets, Resource.UIState];
		const keybindingsPerPlatform = config.get<boolean>('keybindingsPerPlatform') ?? true;

		const profileSettings = await oldRepository.loadProfileSettings();
		const changed: Array<{ label: string; newContent: string; oldContent: string }> = [];

		const collect = async (label: string, oldUri: Uri, newUri: Uri): Promise<void> => {
			const oldContent = await readOptional(oldUri);
			const newContent = await readOptional(newUri);

			if(oldContent !== newContent) {
				changed.push({ label, newContent: newContent ?? '', oldContent: oldContent ?? '' });
			}
		};

		await collect('extensions.yml', Uri.file(oldRepository.getProfileExtensionsPath()), Uri.file(newRepository.getProfileExtensionsPath()));

		if(!profileSettings.extends) {
			if(resources.includes(Resource.Settings)) {
				await collect('settings.json', Uri.file(oldRepository.getProfileUserSettingsPath()), Uri.file(newRepository.getProfileUserSettingsPath()));
			}

			if(resources.includes(Resource.Keybindings)) {
				await collect('keybindings.json', Uri.file(oldRepository.getProfileKeybindingsPath(oldRepository.profile, keybindingsPerPlatform)), Uri.file(newRepository.getProfileKeybindingsPath(newRepository.profile, keybindingsPerPlatform)));
			}
		}

		if(changed.length > 0) {
			const preview = changed.map((change) => {
				const diff = getTextDiff(change.oldContent, change.newContent);
				const shown = diff.slice(0, 12);

				return [
					change.label,
					...shown.map((line) => `  ${line}`),
					...(diff.length > shown.length ? [`  … and ${diff.length - shown.length} more changed lines`] : []),
				].join('\n');
			}).join('\n');

			const result = await vscode.window.showInformationMessage(
				`Source: ${EXTENSION_NAME}\n\nYour settings have been modified since the last save:\n\n${preview}`,
				{
					modal: true,
				},
				'Upload',
				'View differences',
			);

			if(result === 'Upload') {
				return upload();
			}

			if(result === 'View differences') {
				await vscode.commands.executeCommand('syncSettings.viewDifferences');
			}
		}
	}
}

async function readOptional(uri: Uri): Promise<string | undefined> { // {{{
	try {
		return await fse.readFile(uri.fsPath, 'utf8');
	}
	catch {
		return undefined;
	}
} // }}}
