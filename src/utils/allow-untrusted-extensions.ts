import vscode from 'vscode';

type SupportEntry = boolean | { supported?: boolean; version?: string };

export async function allowUntrustedExtensions(ids: string[]): Promise<void> { // {{{
	const configuration = vscode.workspace.getConfiguration('extensions');
	const current = configuration.inspect<Record<string, SupportEntry>>('supportUntrustedWorkspaces')?.globalValue ?? {};
	const updated: Record<string, SupportEntry> = { ...current };
	let changed = false;

	for(const id of ids) {
		const entry = updated[id];
		const supported = entry === true || (entry !== null && typeof entry === 'object' ? entry.supported : entry);

		if(supported === false || supported === true) {
			continue;
		}

		updated[id] = { supported: true };
		changed = true;
	}

	if(changed) {
		await configuration.update('supportUntrustedWorkspaces', updated, vscode.ConfigurationTarget.Global);
	}
} // }}}
