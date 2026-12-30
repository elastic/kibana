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
  panosError,
  runAction,
  sent,
} from './test_helpers';

const CATEGORY = `${DG_XPATH}/profiles/custom-url-category/entry[@name='blocked']`;

describe('blockUrl and unblockUrl', () => {
  it('adds the pattern to a URL List category and removes it again', async () => {
    const ctx = mockCtx([
      ok(),
      ok(),
      notFound(),
      panosError('7', 'No object to delete in delete handler'),
    ]);
    await runAction('blockUrl', ctx, {
      url: '*.example.com/a&b',
      categoryName: 'blocked',
    });
    await expect(
      runAction('unblockUrl', ctx, {
        url: '*.example.com/a&b',
        categoryName: 'blocked',
      })
    ).resolves.toMatchObject({ outcome: 'deleted' });
    await expect(
      runAction('unblockUrl', ctx, {
        url: 'other.example.com',
        categoryName: 'blocked',
      })
    ).resolves.toMatchObject({ outcome: 'notFound' });
    await expect(
      runAction('unblockUrl', ctx, {
        url: 'other.example.com',
        categoryName: 'missing',
      })
    ).resolves.toMatchObject({ outcome: 'notFound' });
    expect(sent(ctx).map(({ query, form }) => ({ query, form }))).toEqual([
      {
        query: { type: 'config', action: 'set' },
        form: {
          xpath: CATEGORY,
          element: '<list><member>*.example.com/a&amp;b</member></list><type>URL List</type>',
        },
      },
      {
        query: { type: 'config', action: 'delete' },
        form: { xpath: `${CATEGORY}/list/member[text()='*.example.com/a&b']` },
      },
      {
        query: { type: 'config', action: 'delete' },
        form: { xpath: `${CATEGORY}/list/member[text()='other.example.com']` },
      },
      {
        query: { type: 'config', action: 'delete' },
        form: {
          xpath: `${DG_XPATH}/profiles/custom-url-category/entry[@name='missing']/list/member[text()='other.example.com']`,
        },
      },
    ]);
  });

  it('checks the inputs', () => {
    expectInputs('blockUrl', [
      [{ url: 'example.com', categoryName: 'c' }, true],
      [{ url: ' ', categoryName: 'c' }, false],
      [{ url: 'x'.repeat(255), categoryName: 'c' }, true],
      [{ url: 'x'.repeat(256), categoryName: 'c' }, false],
      [{ url: 'example.com' }, false],
    ]);
  });
});

describe('getCustomUrlCategory', () => {
  it('returns the category with its list', async () => {
    const ctx = mockCtx([
      ok(
        '<result><entry name="blocked"><list><member>example.com</member></list><type>URL List</type></entry></result>'
      ),
    ]);
    await expect(runAction('getCustomUrlCategory', ctx, { name: 'blocked' })).resolves.toEqual({
      entry: {
        name: 'blocked',
        list: { member: ['example.com'] },
        type: 'URL List',
      },
    });
    expect(sent(ctx)[0].form.xpath).toBe(CATEGORY);
  });
});

describe('getUrlCategory', () => {
  it('runs the test command on the target firewall', async () => {
    const ctx = mockCtx(
      [ok('<result>www.example.com computer-and-internet-info (Base db)</result>')],
      {
        ...PANORAMA_CONFIG,
        targetSerial: '0079',
      }
    );
    await expect(runAction('getUrlCategory', ctx, { url: 'www.example.com' })).resolves.toEqual({
      result: 'www.example.com computer-and-internet-info (Base db)',
    });
    expect(sent(ctx)[0]).toMatchObject({
      query: { type: 'op' },
      form: { cmd: '<test><url>www.example.com</url></test>', target: '0079' },
    });
  });

  it('refuses a Panorama connection without a target serial before sending', async () => {
    const ctx = mockCtx([]);
    await expect(runAction('getUrlCategory', ctx, { url: 'example.com' })).rejects.toThrow(
      'getUrlCategory runs on a firewall'
    );
    expect(ctx.client.request).not.toHaveBeenCalled();
  });
});
