/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DG_XPATH, expectInputs, mockCtx, notFound, ok, runAction, sent } from './test_helpers';

const GROUP = `${DG_XPATH}/address-group/entry[@name='g']`;

describe('createAddressGroup', () => {
  it('sets a static group with its members', async () => {
    const ctx = mockCtx([ok()]);
    await runAction('createAddressGroup', ctx, {
      name: 'g',
      groupType: 'static',
      members: ['a', 'b'],
      description: 'd',
    });
    expect(sent(ctx)[0].form).toEqual({
      xpath: `${DG_XPATH}/address-group`,
      element:
        '<entry name="g"><static><member>a</member><member>b</member></static><description>d</description></entry>',
    });
  });

  it('sets a dynamic group with an escaped filter', async () => {
    const ctx = mockCtx([ok()]);
    await runAction('createAddressGroup', ctx, {
      name: 'g',
      groupType: 'dynamic',
      filter: "'a' and 'b'",
    });
    expect(sent(ctx)[0].form.element).toBe(
      '<entry name="g"><dynamic><filter>&apos;a&apos; and &apos;b&apos;</filter></dynamic></entry>'
    );
  });

  it('refuses a static group without members and a dynamic group without filter', async () => {
    await expect(
      runAction('createAddressGroup', mockCtx([]), {
        name: 'g',
        groupType: 'static',
      })
    ).rejects.toThrow('createAddressGroup: a static group needs members');
    await expect(
      runAction('createAddressGroup', mockCtx([]), {
        name: 'g',
        groupType: 'dynamic',
        members: ['a'],
      })
    ).rejects.toThrow('createAddressGroup: a dynamic group needs filter');
  });

  it('refuses a blank dynamic filter in the input', () => {
    expectInputs('createAddressGroup', [
      [{ name: 'g', groupType: 'dynamic', filter: "'bad-ip'" }, true],
      [{ name: 'g', groupType: 'dynamic', filter: '   ' }, false],
    ]);
  });
});

describe('editAddressGroup', () => {
  it('adds members in one call', async () => {
    const ctx = mockCtx([ok()]);
    const result = await runAction('editAddressGroup', ctx, {
      name: 'g',
      add: ['n1', 'n2'],
    });
    expect(sent(ctx).map(({ query, form }) => ({ query, form }))).toEqual([
      {
        query: { type: 'config', action: 'set' },
        form: {
          xpath: `${GROUP}/static`,
          element: '<member>n1</member><member>n2</member>',
        },
      },
    ]);
    expect(result).toMatchObject({ added: ['n1', 'n2'] });
  });

  it('removes one member in one call and reports removed or notFound', async () => {
    const ctx = mockCtx([ok(), notFound()]);
    await expect(
      runAction('editAddressGroup', ctx, { name: 'g', remove: 'old' })
    ).resolves.toMatchObject({ outcome: 'removed', removed: 'old' });
    await expect(
      runAction('editAddressGroup', ctx, { name: 'g', remove: "o'brien" })
    ).resolves.toMatchObject({ outcome: 'notFound', removed: "o'brien" });
    expect(sent(ctx).map(({ query, form }) => ({ query, form }))).toEqual([
      {
        query: { type: 'config', action: 'delete' },
        form: { xpath: `${GROUP}/static/member[text()='old']` },
      },
      {
        query: { type: 'config', action: 'delete' },
        form: { xpath: `${GROUP}/static/member[text()="o'brien"]` },
      },
    ]);
  });

  it.each([[{}], [{ add: [] }], [{ add: ['a'], remove: 'b' }]])(
    'refuses %j before sending',
    async (input) => {
      const ctx = mockCtx([]);
      await expect(runAction('editAddressGroup', ctx, { name: 'g', ...input })).rejects.toThrow(
        'editAddressGroup needs add (at least one member) or remove (one member), not both'
      );
      expect(ctx.client.request).not.toHaveBeenCalled();
    }
  );

  it('refuses a name it cannot address before sending', async () => {
    const ctx = mockCtx([]);
    await expect(
      runAction('editAddressGroup', ctx, { name: 'g', remove: `a'b"c` })
    ).rejects.toThrow('cannot be used in an XPath; no request was sent.');
    expect(ctx.client.request).not.toHaveBeenCalled();
  });

  it('takes one member to remove', () => {
    expectInputs('editAddressGroup', [
      [{ name: 'g', remove: 'a' }, true],
      [{ name: 'g', remove: ['a'] }, false],
    ]);
  });
});

describe('getAddressGroup, listAddressGroups and deleteAddressGroup', () => {
  it('reads one group, lists groups and deletes', async () => {
    const ctx = mockCtx([
      ok('<result><entry name="g"><static><member>a</member></static></entry></result>'),
      ok('<result total-count="2" count="2"><entry name="g"/><entry name="h"/></result>'),
      ok(),
    ]);
    await expect(runAction('getAddressGroup', ctx, { name: 'g' })).resolves.toEqual({
      entry: { name: 'g', static: { member: ['a'] } },
    });
    await expect(runAction('listAddressGroups', ctx, {})).resolves.toEqual({
      truncated: false,
      entry: [{ name: 'g' }, { name: 'h' }],
    });
    await expect(runAction('deleteAddressGroup', ctx, { name: 'g' })).resolves.toMatchObject({
      outcome: 'deleted',
    });
    expect(sent(ctx).map((request) => request.form.xpath)).toEqual([
      GROUP,
      `${DG_XPATH}/address-group/entry[position() > 0 and position() <= 26]`,
      GROUP,
    ]);
  });

  it('lists an empty location as no entries', async () => {
    const ctx = mockCtx([ok('<result total-count="0" count="0"/>')]);
    await expect(runAction('listAddressGroups', ctx, { shared: true })).resolves.toEqual({
      truncated: false,
      entry: [],
    });
    expect(sent(ctx)[0].form.xpath).toBe(
      '/config/shared/address-group/entry[position() > 0 and position() <= 26]'
    );
  });

  it('checks the inputs', () => {
    expectInputs('getAddressGroup', [
      [{ name: 'g' }, true],
      [{ name: 'x'.repeat(257) }, false],
      [{}, false],
    ]);
  });
});
