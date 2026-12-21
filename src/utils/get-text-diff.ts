export function getTextDiff(oldText: string, newText: string): string[] { // {{{
	const oldLines = oldText.split('\n');
	const newLines = newText.split('\n');

	if(oldLines.length * newLines.length > 250000) {
		return [`~ ${oldLines.length} -> ${newLines.length} lines (changed)`];
	}

	const lengths: number[][] = Array.from({ length: oldLines.length + 1 }, () => new Array<number>(newLines.length + 1).fill(0));

	for(let i = oldLines.length - 1; i >= 0; i -= 1) {
		for(let j = newLines.length - 1; j >= 0; j -= 1) {
			lengths[i][j] = oldLines[i] === newLines[j]
				? lengths[i + 1][j + 1] + 1
				: Math.max(lengths[i + 1][j], lengths[i][j + 1]);
		}
	}

	const result: string[] = [];
	let i = 0;
	let j = 0;

	while(i < oldLines.length && j < newLines.length) {
		if(oldLines[i] === newLines[j]) {
			i += 1;
			j += 1;
		}
		else if(lengths[i + 1][j] >= lengths[i][j + 1]) {
			result.push(`- ${oldLines[i]}`);
			i += 1;
		}
		else {
			result.push(`+ ${newLines[j]}`);
			j += 1;
		}
	}

	while(i < oldLines.length) {
		result.push(`- ${oldLines[i]}`);
		i += 1;
	}

	while(j < newLines.length) {
		result.push(`+ ${newLines[j]}`);
		j += 1;
	}

	return result;
} // }}}
