import { simpleGit } from 'simple-git';

import { exists } from './exists.js';

export type GitBranchesResult = {
	branches: string[];
	defaultBranch?: string;
	error?: string;
};

const $timeoutMs = 15000;

export function parseLsRemote(output: string): GitBranchesResult { // {{{
	const branches: string[] = [];
	let defaultBranch: string | undefined;

	for(const line of output.split('\n')) {
		const trimmed = line.trim();
		const symref = /^ref:\s+refs\/heads\/(\S+)\s+HEAD$/.exec(trimmed);
		const head = /refs\/heads\/(\S+)$/.exec(trimmed);

		if(symref) {
			[, defaultBranch] = symref;
		}
		else if(head) {
			const [, branchName] = head;

			if(!branches.includes(branchName)) {
				branches.push(branchName);
			}
		}
	}

	branches.sort();

	return {
		branches,
		...(defaultBranch ? { defaultBranch } : {}),
	};
} // }}}

export async function getGitBranches(input: { path?: string; url?: string }): Promise<GitBranchesResult> { // {{{
	try {
		if(input.path) {
			if(!await exists(input.path)) {
				return { branches: [], error: 'The local repository path does not exist' };
			}

			const git = simpleGit(input.path);

			if(!await git.checkIsRepo()) {
				return { branches: [], error: 'The local path is not a git repository' };
			}

			const locals = await git.branchLocal();

			return { branches: [...locals.all].sort() };
		}

		const url = input.url?.trim();

		if(!url || url.startsWith('-')) {
			return { branches: [] };
		}

		// `--heads` would hide the symref line; the parser keeps only refs/heads/* anyway
		return parseLsRemote(await withTimeout(simpleGit().listRemote(['--symref', url])));
	}
	catch(error: unknown) {
		return {
			branches: [],
			error: firstLine(error instanceof Error ? error.message : String(error)),
		};
	}
} // }}}

async function withTimeout<T>(promise: Promise<T>): Promise<T> { // {{{
	let timer: ReturnType<typeof setTimeout> | undefined;

	try {
		return await Promise.race([
			promise,
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => reject(new Error(`Timed out listing branches after ${$timeoutMs / 1000}s`)), $timeoutMs);
			}),
		]);
	}
	finally {
		if(timer) {
			clearTimeout(timer);
		}
	}
} // }}}

function firstLine(message: string): string { // {{{
	const line = message.split('\n').find((part) => part.trim().length > 0) ?? message;

	return line.trim().slice(0, 200);
} // }}}
