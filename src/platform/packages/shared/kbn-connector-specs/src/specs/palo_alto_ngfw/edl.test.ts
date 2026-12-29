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
  mockCtx,
  notFound,
  ok,
  PANORAMA_CONFIG,
  runAction,
  sent,
  xml,
} from './test_helpers';

const EDL = `${DG_XPATH}/external-list/entry[@name='feed']`;
const SOURCE = 'https://lists.example.com/block.txt?a=1&b=2';

describe('createEdl and editEdl', () => {
  it('sets the type node with the default hourly interval', async () => {
    const ctx = mockCtx([ok()]);
    await runAction('createEdl', ctx, {
      name: 'feed',
      listType: 'ip',
      sourceUrl: SOURCE,
    });
    expect(sent(ctx)[0]).toMatchObject({
      query: { type: 'config', action: 'set' },
      form: {
        xpath: EDL,
        element:
          '<type><ip><url>https://lists.example.com/block.txt?a=1&amp;b=2</url><recurring><hourly/></recurring></ip></type>',
      },
    });
  });

  it('replaces the whole type node with every value', async () => {
    const ctx = mockCtx([ok()]);
    await runAction('editEdl', ctx, {
      name: 'feed',
      listType: 'domain',
      sourceUrl: 'https://lists.example.com/d.txt',
      recurring: 'five-minute',
      description: 'd',
    });
    expect(sent(ctx)[0]).toMatchObject({
      query: { type: 'config', action: 'edit' },
      form: {
        xpath: `${EDL}/type`,
        element:
          '<type><domain><url>https://lists.example.com/d.txt</url><recurring><five-minute/></recurring><description>d</description></domain></type>',
      },
    });
  });

  it('accepts only https source URLs and requires sourceUrl on edit', () => {
    expectInputs('createEdl', [
      [{ name: 'f', listType: 'url', sourceUrl: 'https://x.example.com/l' }, true],
      [{ name: 'f', listType: 'url', sourceUrl: 'http://x.example.com/l' }, false],
      [{ name: 'f', listType: 'mac', sourceUrl: 'https://x.example.com/l' }, false],
      [
        {
          name: 'f',
          listType: 'ip',
          sourceUrl: 'https://x.example.com/l',
          recurring: 'five-minute',
        },
        true,
      ],
      [
        {
          name: 'f',
          listType: 'ip',
          sourceUrl: 'https://x.example.com/l',
          recurring: 'daily',
        },
        false,
      ],
    ]);
    expectInputs('editEdl', [[{ name: 'f', listType: 'ip' }, false]]);
  });

  it('takes a predefined list name for predefined-ip and an https URL of at most 255 characters otherwise', () => {
    const url = (length: number) => `https://x.example.com/${'a'.repeat(length - 22)}`;
    expectInputs('createEdl', [
      [
        {
          name: 'f',
          listType: 'predefined-ip',
          sourceUrl: 'panw-highrisk-ip-list',
        },
        true,
      ],
      [{ name: 'f', listType: 'predefined-ip', sourceUrl: 'p'.repeat(31) }, true],
      [{ name: 'f', listType: 'predefined-ip', sourceUrl: 'p'.repeat(32) }, false],
      [
        {
          name: 'f',
          listType: 'predefined-ip',
          sourceUrl: 'https://a.example/p.txt',
        },
        false,
      ],
      [{ name: 'f', listType: 'ip', sourceUrl: 'panw-highrisk-ip-list' }, false],
      [{ name: 'f', listType: 'ip', sourceUrl: url(255) }, true],
      [{ name: 'f', listType: 'ip', sourceUrl: url(256) }, false],
    ]);
    expectInputs('editEdl', [
      [
        {
          name: 'f',
          listType: 'predefined-ip',
          sourceUrl: 'panw-known-ip-list',
        },
        true,
      ],
      [{ name: 'f', listType: 'domain', sourceUrl: 'panw-known-ip-list' }, false],
    ]);
  });
});

describe('refreshEdl and getEdlEntries', () => {
  it('sends the operational commands to the target firewall', async () => {
    const ctx = mockCtx(
      [
        xml('', 'success'),
        ok(
          '<result total-count="1" count="1"><external-list><vsys>(null)</vsys><name>feed</name><total-valid>2</total-valid><total-ignored>0</total-ignored><total-invalid>0</total-invalid><valid-members><member>192.0.2.10</member><member>192.0.2.11</member></valid-members></external-list></result>'
        ),
      ],
      { ...PANORAMA_CONFIG, targetSerial: '0079' }
    );
    await expect(runAction('refreshEdl', ctx, { name: 'feed', listType: 'ip' })).resolves.toEqual({
      status: 'success',
    });
    await expect(
      runAction('getEdlEntries', ctx, {
        name: 'feed',
        listType: 'ip',
        limit: 1,
      })
    ).resolves.toEqual({
      vsys: '(null)',
      name: 'feed',
      'total-valid': '2',
      'total-ignored': '0',
      'total-invalid': '0',
      truncated: true,
      entry: ['192.0.2.10'],
    });
    expect(sent(ctx).map((request) => request.form)).toEqual([
      {
        cmd: '<request><system><external-list><refresh><type><ip><name>feed</name></ip></type></refresh></external-list></system></request>',
        target: '0079',
      },
      {
        cmd: '<request><system><external-list><show><type><ip><name>feed</name><num-records>2</num-records><anchor>1</anchor></ip></type></show></external-list></system></request>',
        target: '0079',
      },
    ]);
  });
});

describe('refreshEdl and getEdlEntries on a firewall', () => {
  it('send the virtual system of the connection', async () => {
    const ctx = mockCtx([ok(), ok('<result><external-list/></result>')], {
      url: 'https://fw.example.com',
      connectionMode: 'firewall',
      vsys: 'vsys2',
    });
    await runAction('refreshEdl', ctx, { name: 'feed', listType: 'ip' });
    await runAction('getEdlEntries', ctx, { name: 'feed', listType: 'ip' });
    expect(sent(ctx).map((request) => request.form.vsys)).toEqual(['vsys2', 'vsys2']);
  });
});

describe('refreshEdl while a refresh of the same list runs', () => {
  it('fails with the device message', async () => {
    const ctx = mockCtx([
      xml(
        '<msg><line>CLI Refresh for the same external dynamic list is in progress. Please try again later</line></msg>',
        'error'
      ),
    ]);
    await expect(runAction('refreshEdl', ctx, { name: 'feed', listType: 'ip' })).rejects.toThrow(
      'refreshEdl failed: PAN-OS error: CLI Refresh for the same external dynamic list is in progress. Please try again later'
    );
  });
});

describe('listEdls, getEdl and deleteEdl', () => {
  it('lists, reads and deletes in the configured location', async () => {
    const ctx = mockCtx([
      ok('<result total-count="1" count="1"><entry name="feed"/></result>'),
      ok(
        '<result><entry name="feed"><type><ip><url>https://l.example.com</url></ip></type></entry></result>'
      ),
      notFound(),
    ]);
    await expect(runAction('listEdls', ctx, {})).resolves.toEqual({
      truncated: false,
      entry: [{ name: 'feed' }],
    });
    await expect(runAction('getEdl', ctx, { name: 'feed' })).resolves.toMatchObject({
      entry: { name: 'feed' },
    });
    await expect(runAction('deleteEdl', ctx, { name: 'feed' })).resolves.toMatchObject({
      outcome: 'notFound',
    });
    expect(sent(ctx).map((request) => request.form.xpath)).toEqual([
      `${DG_XPATH}/external-list/entry[position() > 0 and position() <= 26]`,
      EDL,
      EDL,
    ]);
  });
});
