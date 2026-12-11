/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  DG_XPATH,
  expectInputs,
  FIREWALL_CONFIG,
  mockCtx,
  notFound,
  ok,
  panosError,
  runAction,
  sent,
  VSYS_XPATH,
} from './test_helpers';

const PRE = `${DG_XPATH}/pre-rulebase/security/rules`;
const ANY_EXCEPT = (parts: Record<string, string>) =>
  `<from>${parts.from ?? '<member>any</member>'}</from><to><member>any</member></to>` +
  `<source>${parts.source ?? '<member>any</member>'}</source>` +
  `<destination>${parts.destination ?? '<member>any</member>'}</destination>` +
  '<source-user><member>any</member></source-user>' +
  `<application>${parts.application ?? '<member>any</member>'}</application>` +
  `<service>${parts.service ?? '<member>application-default</member>'}</service>` +
  `<category>${parts.category ?? '<member>any</member>'}</category>`;

describe('createRule', () => {
  it('sends one edit of the whole entry with defaults for unset fields in the pre rulebase', async () => {
    const ctx = mockCtx([ok()]);
    await runAction('createRule', ctx, {
      name: 'r1',
      sources: ['blk-group'],
      action: 'deny',
      description: 'd',
      disabled: true,
    });
    expect(sent(ctx).map(({ query, form }) => ({ query, form }))).toEqual([
      {
        query: { type: 'config', action: 'edit' },
        form: {
          xpath: `${PRE}/entry[@name='r1']`,
          element: `<entry name="r1">${ANY_EXCEPT({
            source: '<member>blk-group</member>',
          })}<action>deny</action><description>d</description><disabled>yes</disabled></entry>`,
        },
      },
    ]);
  });

  it('uses the post rulebase on Panorama and the vsys rulebase on a firewall', async () => {
    const panorama = mockCtx([ok()]);
    await runAction('createRule', panorama, {
      name: 'r',
      action: 'allow',
      rulebase: 'post',
    });
    expect(sent(panorama)[0].form.xpath).toBe(
      `${DG_XPATH}/post-rulebase/security/rules/entry[@name='r']`
    );
    const firewall = mockCtx([ok()], FIREWALL_CONFIG);
    await runAction('createRule', firewall, {
      name: 'r',
      action: 'allow',
      rulebase: 'post',
    });
    expect(sent(firewall)[0].form.xpath).toBe(
      `${VSYS_XPATH}/rulebase/security/rules/entry[@name='r']`
    );
  });

  it('checks the inputs', () => {
    expectInputs('createRule', [
      [{ name: 'r', action: 'reset-both' }, true],
      [{ name: 'r', action: 'block' }, false],
      [{ name: 'r', action: 'deny', rulebase: 'middle' }, false],
      [{ action: 'deny' }, false],
    ]);
  });
});

describe('blockApplication', () => {
  it('denies one application on every port with one edit of the whole entry', async () => {
    const ctx = mockCtx([ok()]);
    await runAction('blockApplication', ctx, { name: 'r', application: 'ssh' });
    expect(sent(ctx).map(({ query, form }) => ({ query, form }))).toEqual([
      {
        query: { type: 'config', action: 'edit' },
        form: {
          xpath: `${PRE}/entry[@name='r']`,
          element: `<entry name="r">${ANY_EXCEPT({
            application: '<member>ssh</member>',
            service: '<member>any</member>',
          })}<action>deny</action></entry>`,
        },
      },
    ]);
  });
});

describe('editRule', () => {
  const rule = ok('<result total-count="1" count="1"><entry name="r"/></result>');
  const read = {
    query: { type: 'config', action: 'get' },
    form: { xpath: `${PRE}/entry[@name='r']` },
  };

  it('reads the rule, then replaces a list field and sets a scalar field', async () => {
    const ctx = mockCtx([rule, ok(), rule, ok()]);
    await runAction('editRule', ctx, {
      name: 'r',
      field: 'source',
      value: ['a', 'b'],
    });
    await runAction('editRule', ctx, {
      name: 'r',
      field: 'disabled',
      value: ['yes'],
    });
    expect(sent(ctx).map(({ query, form }) => ({ query, form }))).toEqual([
      read,
      {
        query: { type: 'config', action: 'edit' },
        form: {
          xpath: `${PRE}/entry[@name='r']/source`,
          element: '<source><member>a</member><member>b</member></source>',
        },
      },
      read,
      {
        query: { type: 'config', action: 'edit' },
        form: {
          xpath: `${PRE}/entry[@name='r']/disabled`,
          element: '<disabled>yes</disabled>',
        },
      },
    ]);
  });

  it('sends no edit when the rule does not exist', async () => {
    const ctx = mockCtx([notFound()]);
    await expect(
      runAction('editRule', ctx, {
        name: 'r',
        field: 'action',
        value: ['deny'],
      })
    ).rejects.toThrow(
      'editRule: the security rule r does not exist in this rulebase; no change was sent.'
    );
    expect(sent(ctx).map(({ query, form }) => ({ query, form }))).toEqual([read]);
  });

  it.each([
    [{ field: 'disabled', value: ['maybe'] }, 'editRule: disabled takes yes or no'],
    [{ field: 'action', value: ['block'] }, 'editRule: action takes one of allow, deny'],
    [{ field: 'description', value: ['a', 'b'] }, 'editRule: description takes exactly one value'],
  ])('refuses %j before sending', async (input, message) => {
    const ctx = mockCtx([]);
    await expect(runAction('editRule', ctx, { name: 'r', ...input })).rejects.toThrow(message);
    expect(ctx.client.request).not.toHaveBeenCalled();
  });

  it('needs at least one value', () => {
    expectInputs('editRule', [
      [{ name: 'r', field: 'action', value: ['deny'] }, true],
      [{ name: 'r', field: 'action', value: [] }, false],
    ]);
  });
});

describe('moveRule', () => {
  it('sends where and dst for before', async () => {
    const ctx = mockCtx([ok()]);
    await runAction('moveRule', ctx, {
      name: 'r',
      where: 'before',
      destinationRule: 'allow-all',
    });
    expect(sent(ctx)[0]).toMatchObject({
      query: { type: 'config', action: 'move' },
      form: {
        xpath: `${PRE}/entry[@name='r']`,
        where: 'before',
        dst: 'allow-all',
      },
    });
  });

  it('reports a rule already in place (code 14) with the device message', async () => {
    const ctx = mockCtx([panosError('14', 'already at the top')]);
    await expect(runAction('moveRule', ctx, { name: 'r', where: 'top' })).resolves.toEqual({
      status: 'error',
      code: '14',
      message: 'already at the top',
    });
  });

  it('refuses destinationRule for top and its absence for after', async () => {
    await expect(
      runAction('moveRule', mockCtx([]), {
        name: 'r',
        where: 'top',
        destinationRule: 'x',
      })
    ).rejects.toThrow('moveRule: destinationRule is required for before and after');
    await expect(runAction('moveRule', mockCtx([]), { name: 'r', where: 'after' })).rejects.toThrow(
      'moveRule: destinationRule is required for before and after'
    );
  });
});

describe('listRules, getRule and deleteRule', () => {
  it('lists in order, reads one and reports a missing rule', async () => {
    const ctx = mockCtx([
      ok('<result total-count="2" count="2"><entry name="a"/><entry name="b"/></result>'),
      ok('<result><entry name="a"><action>deny</action></entry></result>'),
      notFound(),
    ]);
    await expect(runAction('listRules', ctx, {})).resolves.toEqual({
      truncated: false,
      entry: [{ name: 'a' }, { name: 'b' }],
    });
    await expect(runAction('getRule', ctx, { name: 'a' })).resolves.toEqual({
      entry: { name: 'a', action: 'deny' },
    });
    await expect(runAction('deleteRule', ctx, { name: 'a' })).resolves.toMatchObject({
      outcome: 'notFound',
    });
  });

  it('returns no entry when the device answers the read with error code 13', async () => {
    const ctx = mockCtx([panosError('13', 'No such node')]);
    await expect(runAction('getRule', ctx, { name: 'a' })).resolves.toEqual({});
  });
});
