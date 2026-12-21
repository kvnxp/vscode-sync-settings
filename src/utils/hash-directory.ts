import { createHash } from 'crypto';
import fse from 'fs-extra';
import path from 'path';

import { exists } from './exists.js';

export async function hashDirectory(directory: string): Promise<Record<string, string>> { // {{{
	const hashes: Record<string, string> = {};

	await walk(directory, '');

	return hashes;

	async function walk(current: string, prefix: string): Promise<void> {
		if(!await exists(current)) {
			return;
		}

		const names = (await fse.readdir(current)).sort();

		for(const name of names) {
			const relative = prefix ? `${prefix}/${name}` : name;
			const fullPath = path.join(current, name);
			const stat = await fse.stat(fullPath);

			if(stat.isDirectory()) {
				await walk(fullPath, relative);
			}
			else if(stat.isFile()) {
				const hash = createHash('sha256').update(await fse.readFile(fullPath)).digest('hex');

				hashes[relative] = hash;
			}
		}
	}
} // }}}
