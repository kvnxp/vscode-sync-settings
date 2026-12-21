export type BaselineHashes = Record<string, string>;

export type SyncDecision = 'conflict' | 'download' | 'none' | 'upload';

export function decideSyncAction(baseline: BaselineHashes | undefined, local: BaselineHashes, remote: BaselineHashes): SyncDecision { // {{{
	if(hashesEqual(local, remote)) {
		return 'none';
	}

	if(!baseline) {
		return 'conflict';
	}

	const localChanged = changedPaths(baseline, local).length > 0;
	const remoteChanged = changedPaths(baseline, remote).length > 0;

	if(localChanged && !remoteChanged) {
		return 'upload';
	}

	if(remoteChanged && !localChanged) {
		return 'download';
	}

	return 'conflict';
} // }}}

export function hashesEqual(a: BaselineHashes, b: BaselineHashes): boolean { // {{{
	return changedPaths(a, b).length === 0;
} // }}}

export function changedPaths(a: BaselineHashes, b: BaselineHashes): string[] { // {{{
	const changed: string[] = [];
	const keys = new Set([...Object.keys(a), ...Object.keys(b)]);

	for(const key of [...keys].sort()) {
		if(a[key] !== b[key]) {
			changed.push(key);
		}
	}

	return changed;
} // }}}
