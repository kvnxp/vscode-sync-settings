import type { Settings } from '../settings.js';

import path from 'path';
import Rsync from 'rsync';

import { FileRepository } from './file.js';
import { RepositoryType } from '../repository-type.js';
import { Logger } from '../utils/logger.js';
import { TemporaryRepository } from '../utils/temporary-repository.js';

function getRsyncError(error: Error, stderr: string): Error { // {{{
	const details = stderr.trim();

	if(details.length > 0) {
		return new Error(`${error.message}\n${details}`);
	}

	return error;
} // }}}

export class RsyncRepository extends FileRepository {
	protected _remoteUrl: string;
	protected _shell: string;

	public constructor(settings: Settings) { // {{{
		super(settings, TemporaryRepository.getPath(settings));

		this._remoteUrl = settings.repository.url!;
		this._shell = settings.repository.shell ?? 'ssh';
	} // }}}

	public override get type(): RepositoryType { // {{{
		return RepositoryType.RSYNC;
	} // }}}

	public override async download(): Promise<boolean> { // {{{
		this.checkInitialized();

		if(await this.pull()) {
			return super.download();
		}

		return false;
	} // }}}

	public override async forceDownload(): Promise<boolean> { // {{{
		this._initialized = true;

		return this.restoreProfile();
	} // }}}

	public override async forceUpload(): Promise<boolean> { // {{{
		this._initialized = true;

		await this.serializeProfile();

		return this.push();
	} // }}}

	public override async initialize(): Promise<void> { // {{{
		await TemporaryRepository.initialize(this._settings, this.type, this._remoteUrl);

		await super.initialize();
	} // }}}

	public override async pull(): Promise<boolean> { // {{{
		Logger.info('pull from remote');

		const rsync = new Rsync()
			.shell(this._shell)
			.flags('az')
			.source(`${this._remoteUrl}/*`)
			.destination(this._rootPath);

		return new Promise((resolve) => {
			let stderr = '';

			const cmdProc = rsync.execute((error) => {
				if(error) {
					Logger.error(getRsyncError(error, stderr));

					resolve(false);
				}
				else {
					Logger.info('pull done');

					resolve(true);
				}
			});

			// the rsync lib has a bug in its output() handler: the stderr handler is
			// registered as the stdout one, so stderr is captured on the child process directly
			cmdProc.stderr?.on('data', (data: Buffer) => {
				stderr += data.toString();
			});
		});
	} // }}}

	public override async terminate(): Promise<void> { // {{{
		await TemporaryRepository.terminate(this._settings);
	} // }}}

	public override async upload(): Promise<boolean> { // {{{
		if(await super.upload()) {
			return this.push();
		}

		return false;
	} // }}}


	protected async push(): Promise<boolean> { // {{{
		Logger.info('push to remote');

		const rsync = new Rsync()
			.shell(this._shell)
			.flags('az')
			.source(path.join(this._rootPath, '*'))
			.destination(this._remoteUrl);

		return new Promise((resolve) => {
			let stderr = '';

			const cmdProc = rsync.execute((error) => {
				if(error) {
					Logger.error(getRsyncError(error, stderr));

					resolve(false);
				}
				else {
					Logger.info('push done');

					resolve(true);
				}
			});

			// the rsync lib has a bug in its output() handler: the stderr handler is
			// registered as the stdout one, so stderr is captured on the child process directly
			cmdProc.stderr?.on('data', (data: Buffer) => {
				stderr += data.toString();
			});
		});
	} // }}}
}
