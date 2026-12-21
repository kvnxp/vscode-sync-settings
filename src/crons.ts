import vscode from 'vscode';

export type Crons = {
	download?: string;
	review?: string;
	sync?: string;
	upload?: string;
};

const $cronsIds: Crons = {
	sync: '',
};

export async function setupCrons(): Promise<void> {
	if($cronsIds.sync) {
		await vscode.commands.executeCommand('cronTasks.unregister', $cronsIds.sync);

		$cronsIds.sync = '';
	}

	const config = vscode.workspace.getConfiguration('syncSettings');
	const crons = config.get<Crons>('crons') ?? {};
	const expression = crons.sync ?? crons.upload ?? crons.download ?? crons.review;

	if(expression) {
		$cronsIds.sync = await vscode.commands.executeCommand('cronTasks.register', expression, 'syncSettings.sync');
	}
}
