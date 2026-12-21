import { expect } from 'chai';

import { getGitBranches, parseLsRemote } from './rewires/settings-page.js';

describe('git branches', () => {
	it('parses ls-remote output with symref', () => { // {{{
		const result = parseLsRemote([
			'ref: refs/heads/main\tHEAD',
			'abc1234\trefs/heads/main',
			'def5678\trefs/heads/feature/x',
			'abc1234\trefs/tags/v1',
			'',
		].join('\n'));

		expect(result.branches).to.eql(['feature/x', 'main']);
		expect(result.defaultBranch).to.eql('main');
	}); // }}}

	it('parses an empty remote', () => { // {{{
		expect(parseLsRemote('')).to.eql({ branches: [] });
	}); // }}}

	it('returns no branches without error when url is empty', async () => { // {{{
		expect(await getGitBranches({})).to.eql({ branches: [] });
		expect(await getGitBranches({ url: '  ' })).to.eql({ branches: [] });
		expect(await getGitBranches({ url: '-evil' })).to.eql({ branches: [] });
	}); // }}}

	it('reports an error for a missing local path', async () => { // {{{
		const result = await getGitBranches({ path: '/definitely-not-a-repo-path' });

		expect(result.branches).to.eql([]);
		expect(result.error).to.include('does not exist');
	}); // }}}
});
