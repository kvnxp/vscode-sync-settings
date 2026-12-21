import { expect } from 'chai';

import { getTextDiff } from '../src/utils/get-text-diff.js';

describe('text diff', () => {
	it('empty when identical', () => { // {{{
		expect(getTextDiff('a\nb', 'a\nb')).to.eql([]);
	}); // }}}

	it('lists added lines', () => { // {{{
		expect(getTextDiff('a\nb', 'a\nb\nc')).to.eql(['+ c']);
	}); // }}}

	it('lists removed lines', () => { // {{{
		expect(getTextDiff('a\nb\nc', 'a\nc')).to.eql(['- b']);
	}); // }}}

	it('lists modified lines in order', () => { // {{{
		expect(getTextDiff('a\nb\nc', 'a\nx\nc')).to.eql(['- b', '+ x']);
	}); // }}}
});
