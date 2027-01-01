/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { buildRpc, getOrigin, loadConfigurationBody, rpcRequest } from './client';
import { canonicalPrefix } from './shared_types';
import {
  httpError,
  loadReply,
  mockCtx,
  RPC_URL,
  xmlReply,
  xnmError,
  xnmWarning,
} from './test_helpers';

describe('getOrigin', () => {
  it('uses only the origin of the device address', () => {
    expect(getOrigin(mockCtx({ config: { url: 'https://srx.example.com:3443/' } }))).toBe(
      'https://srx.example.com:3443'
    );
  });
});

describe('request documents', () => {
  it('escapes caller text with the xml2js builder', () => {
    expect(buildRpc('get-flow-session-information', { 'source-prefix': 'a<b&"c' })).toBe(
      '<get-flow-session-information><source-prefix>a&lt;b&amp;"c</source-prefix></get-flow-session-information>'
    );
  });

  it('loads statements as a set-format text load', () => {
    expect(loadConfigurationBody(['set a', 'delete b'])).toBe(
      '<load-configuration action="set" format="text"><configuration-set>set a\ndelete b</configuration-set></load-configuration>'
    );
  });
});

describe('rpcRequest', () => {
  it('posts the document to the RPC path and returns the reply root and warnings', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(loadReply(xnmWarning('statement not found'))),
    });
    await expect(rpcRequest(ctx, 'unblockIp', '<x/>')).resolves.toEqual({
      root: expect.objectContaining({ 'load-success': '' }),
      warnings: ['statement not found'],
    });
    expect(ctx.client.request).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'POST', url: RPC_URL, data: '<x/>' })
    );
  });

  it('throws the device errors that come back with HTTP 200, with their place', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            `<commit-results>${xnmError(
              'application or application-set must be defined',
              '<edit-path>[edit security policies]</edit-path><statement>NOPE</statement>'
            )}${xnmError('configuration check-out failed')}</commit-results>`
          )
        ),
    });
    await expect(rpcRequest(ctx, 'commitConfig', '<x/>')).rejects.toThrow(
      'Juniper SRX commitConfig was refused by the device: application or application-set must be defined ([edit security policies] NOPE); configuration check-out failed'
    );
  });

  it('throws an error that is the reply root, such as an unknown request', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(xmlReply(xnmError('syntax error', '<token>x</token>'))),
    });
    await expect(rpcRequest(ctx, 'executeRpc', '<x/>')).rejects.toThrow('syntax error (x)');
  });

  it('keeps the axios error and puts the device answer in front of its message', async () => {
    const error = httpError(401, 'Failed to open session to execute RPC');
    const ctx = mockCtx({ request: jest.fn().mockRejectedValue(error) });
    const thrown = await rpcRequest(ctx, 'blockIp', '<x/>').catch((caught) => caught);
    expect(thrown).toBe(error);
    expect(thrown.message).toBe(
      'Failed to open session to execute RPC: Request failed with status code 401'
    );
    expect(thrown.response.status).toBe(401);
  });

  it('fails on an empty reply, which confirms nothing', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue({ status: 200, data: '' }) });
    await expect(rpcRequest(ctx, 'blockIp', '<x/>')).rejects.toThrow(
      'Juniper SRX blockIp: the device answered without a reply document.'
    );
  });
});

describe('canonicalPrefix', () => {
  it('gives a single address its host prefix and IPv6 its RFC 5952 form', () => {
    expect(canonicalPrefix('192.0.2.1')).toBe('192.0.2.1/32');
    expect(canonicalPrefix('198.51.100.0/24')).toBe('198.51.100.0/24');
    expect(canonicalPrefix('2001:DB8:0:0:0:0:0:1')).toBe('2001:db8::1/128');
    expect(canonicalPrefix('2001:db8:0:0::/64')).toBe('2001:db8::/64');
  });
});
