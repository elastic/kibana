/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ThreatConnect } from './threatconnect';
import { API, IND_ID, ctx, httpError, mockClient, ok, parse, run, sent } from './test_helpers';

const testHandler = () => {
  if (!ThreatConnect.test) throw new Error('no test handler');
  return ThreatConnect.test.handler(ctx);
};

const READ_ACTIONS = ['lookupIndicator', 'listIndicators', 'getCase', 'listCases'];

describe('ThreatConnect', () => {
  it('ships for Agent Builder and Workflows with only the read actions as tools', () => {
    expect(ThreatConnect.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
    const tools = Object.entries(ThreatConnect.actions)
      .filter(([, action]) => action.isTool)
      .map(([name]) => name);
    expect(tools.sort()).toEqual([...READ_ACTIONS].sort());
    expect(Object.keys(ThreatConnect.actions)).toHaveLength(17);
  });

  it('uses the origin of the configured URL plus /api/v3', async () => {
    ok({ data: [] });
    await run('listCases', {});
    expect(sent().url).toBe(`${API}/cases`);
  });

  describe('config URL', () => {
    it.each([
      ['https://app.threatconnect.com', true],
      ['https://tc.example.com/auth', true],
      ['http://tc.example.com', false],
      ['https://user:pw@tc.example.com', false],
      ['https://tc.example.com?x=1', false],
      ['https://tc.example.com#frag', false],
    ])('%s is accepted: %s', (url, accepted) => {
      expect(ThreatConnect.schema?.safeParse({ url }).success).toBe(accepted);
    });

    it.each(['foo', 'https://'])('refuses the malformed URL %s without throwing', (url) => {
      expect(ThreatConnect.schema?.safeParse({ url }).success).toBe(false);
    });

    it('takes a URL of up to 2048 characters', () => {
      const url = (length: number) => `https://tc.example.com/${'a'.repeat(length - 23)}`;
      expect(url(2048)).toHaveLength(2048);
      expect(ThreatConnect.schema?.safeParse({ url: url(2048) }).success).toBe(true);
      expect(ThreatConnect.schema?.safeParse({ url: url(2049) }).success).toBe(false);
    });
  });

  describe('test', () => {
    it('lists the owners the token can see', async () => {
      ok({ data: [{ id: 1, name: 'Elastic' }, { id: 2 }], status: 'Success' });
      await expect(testHandler()).resolves.toEqual({ message: 'Connected to ThreatConnect' });
      expect(sent()).toEqual({ method: 'GET', url: `${API}/security/owners` });
    });

    it('throws a 401 for a token without the TC-Token prefix', async () => {
      mockClient.request.mockRejectedValueOnce(httpError(401, { message: 'Invalid token' }));
      await expect(testHandler()).rejects.toThrow('test: 401 Invalid token');
    });
  });

  it('passes a network error without a response through unchanged', async () => {
    const error = new Error('socket hang up');
    mockClient.request.mockRejectedValueOnce(error);
    await expect(run('getCase', { caseId: IND_ID })).rejects.toBe(error);
    expect(error.message).toBe('socket hang up');
  });

  it('refuses unknown fields on every action', () => {
    for (const name of Object.keys(ThreatConnect.actions)) {
      expect(parse(name, { notAField: 1 }).success).toBe(false);
    }
  });
});
