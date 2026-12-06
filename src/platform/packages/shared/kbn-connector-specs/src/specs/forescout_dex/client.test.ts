/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { buildListRequest, getBasicUsername, postFsapi } from './client';

describe('Forescout DEX client', () => {
  it('escapes names and values, so an injected element is sent as text', () => {
    const document = buildListRequest(
      'add_list_values',
      ['a"b'],
      ['</VALUE><VALUE>injected', "x & 'y'"]
    );
    expect(document).toContain(
      '<LIST NAME="a&quot;b"><VALUE>&lt;/VALUE&gt;&lt;VALUE&gt;injected</VALUE><VALUE>x &amp; \'y\'</VALUE></LIST>'
    );
  });

  it('joins the username and the trimmed account name', () => {
    expect(getBasicUsername('dex-user', ' soc-account ')).toBe('dex-user@soc-account');
  });

  it('does not expand an entity declared in the answer and fails closed', async () => {
    const answer = `<?xml version="1.0"?><!DOCTYPE FSAPI [<!ENTITY ok "FSAPI_OK">]><FSAPI><STATUS><CODE>&ok;</CODE></STATUS></FSAPI>`;
    const ctx = {
      client: { post: jest.fn().mockResolvedValue({ status: 200, data: answer }) },
      config: { url: 'https://forescout.example.com', accountName: 'soc-account' },
      secrets: { username: 'dex-user', password: 'secret-password' },
    } as unknown as ActionContext;

    await expect(
      postFsapi(ctx, 'addHostsToList', '/fsapi/niCore/Lists', '<FSAPI/>')
    ).rejects.toThrow(
      'addHostsToList: Forescout returned a response the connector does not recognize'
    );
  });

  it('fails with a clear message when the username or password is missing', async () => {
    const post = jest.fn();
    const ctx = {
      client: { post },
      config: { url: 'https://forescout.example.com', accountName: 'soc-account' },
      secrets: { username: 'dex-user' },
    } as unknown as ActionContext;

    await expect(
      postFsapi(ctx, 'addHostsToList', '/fsapi/niCore/Lists', '<FSAPI/>')
    ).rejects.toThrow('Forescout DEX connector is missing the username or password.');
    expect(post).not.toHaveBeenCalled();
  });

  it('fails with a clear message when the account name is blank', async () => {
    const post = jest.fn();
    const ctx = {
      client: { post },
      config: { url: 'https://forescout.example.com', accountName: '  ' },
      secrets: { username: 'dex-user', password: 'secret-password' },
    } as unknown as ActionContext;

    await expect(
      postFsapi(ctx, 'addHostsToList', '/fsapi/niCore/Lists', '<FSAPI/>')
    ).rejects.toThrow('Forescout DEX connector is missing the account name.');
    expect(post).not.toHaveBeenCalled();
  });
});
