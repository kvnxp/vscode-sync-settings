import { expect } from 'chai';
import { fs, vol } from 'memfs';

import { changedPaths, decideSyncAction, hashesEqual } from '../src/utils/sync-decision.js';
import { hashDirectory } from './rewires/settings-page.js';

describe('sync decision', () => {
	const baseline = { 'a.json': '1', 'b.json': '2' };

	it('none when local and remote match', () => { // {{{
		expect(decideSyncAction(baseline, { 'a.json': '9' }, { 'a.json': '9' })).to.eql('none');
		expect(decideSyncAction(undefined, { 'a.json': '9' }, { 'a.json': '9' })).to.eql('none');
	}); // }}}

	it('upload when only local changed', () => { // {{{
		expect(decideSyncAction(baseline, { 'a.json': '9', 'b.json': '2' }, baseline)).to.eql('upload');
	}); // }}}

	it('download when only remote changed', () => { // {{{
		expect(decideSyncAction(baseline, baseline, { 'a.json': '9', 'b.json': '2' })).to.eql('download');
	}); // }}}

	it('conflict when both changed differently', () => { // {{{
		expect(decideSyncAction(baseline, { 'a.json': '8', 'b.json': '2' }, { 'a.json': '9', 'b.json': '2' })).to.eql('conflict');
	}); // }}}

	it('conflict without baseline when sides differ', () => { // {{{
		expect(decideSyncAction(undefined, { 'a.json': '8' }, { 'a.json': '9' })).to.eql('conflict');
	}); // }}}

	it('hashesEqual and changedPaths', () => { // {{{
		expect(hashesEqual({ a: '1' }, { a: '1' })).to.eql(true);
		expect(hashesEqual({ a: '1' }, { a: '2' })).to.eql(false);
		expect(changedPaths({ a: '1', b: '2' }, { a: '1', c: '3' })).to.eql(['b', 'c']);
	}); // }}}
});

describe('hash directory', () => {
	beforeEach(() => {
		vol.reset();
	});

	it('hashes files recursively with stable keys', async () => { // {{{
		vol.fromJSON({
			'/data/a.json': 'hello',
			'/data/sub/b.json': 'world',
		});

		const hashes = await hashDirectory('/data');

		expect(Object.keys(hashes)).to.eql(['a.json', 'sub/b.json']);
		expect(hashes['a.json']).to.have.lengthOf(64);
		expect(await hashDirectory('/data')).to.eql(hashes);
		expect(await hashDirectory('/missing')).to.eql({});
	}); // }}}

	it('skips symlinks instead of recursing forever', async () => { // {{{
		vol.fromJSON({
			'/data/a.json': 'hello',
		});

		fs.symlinkSync('/data', '/data/loop');

		const hashes = await hashDirectory('/data');

		expect(Object.keys(hashes)).to.eql(['a.json']);
	}); // }}}
});
