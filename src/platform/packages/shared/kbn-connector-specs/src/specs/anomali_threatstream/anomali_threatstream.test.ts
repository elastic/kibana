/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AnomaliThreatStream } from './anomali_threatstream';
import { API_URL, httpError, mockCtx, runAction, sentRequest } from './test_helpers';

const { schema, test } = AnomaliThreatStream;
if (!schema || !test) {
  throw new Error('AnomaliThreatStream needs a config schema and a test handler');
}

describe('AnomaliThreatStream', () => {
  it('ships for Agent Builder and Workflows with the shared API key header auth type', () => {
    expect(AnomaliThreatStream.metadata.id).toBe('.anomali_threatstream');
    expect(AnomaliThreatStream.metadata.supportedFeatureIds).toEqual(['workflows', 'agentBuilder']);
    expect(AnomaliThreatStream.metadata.isTechnicalPreview).toBe(true);
    expect(AnomaliThreatStream.auth?.types).toEqual([
      expect.objectContaining({ type: 'api_key_header_with_tls', defaults: {} }),
    ]);
  });

  it('keeps every state-changing action away from agents', () => {
    const tools = Object.entries(AnomaliThreatStream.actions)
      .filter(([, action]) => action.isTool)
      .map(([name]) => name);
    expect(tools.sort()).toEqual([
      'getDetonationReport',
      'getImportSession',
      'getIncident',
      'getIndicatorReputation',
      'getObservable',
      'listAssociations',
      'listIncidents',
      'listThreatModels',
      'searchIntelligence',
    ]);
  });

  describe('config', () => {
    const parse = (config: Record<string, unknown>) => schema.safeParse(config);

    it('defaults to the US cloud and accepts the EU cloud and an appliance', () => {
      expect(parse({}).data).toEqual({ url: API_URL });
      expect(parse({ url: 'https://api-eu.threatstream.com' }).success).toBe(true);
      expect(parse({ url: 'https://ts.example.internal:8443' }).success).toBe(true);
    });

    it('refuses http', () => {
      expect(parse({ url: 'http://api.threatstream.com' }).success).toBe(false);
    });

    it('accepts a URL of 2048 characters and refuses 2049', () => {
      const urlOf = (length: number) => {
        const prefix = 'https://ts.example.com/';
        return prefix + 'a'.repeat(length - prefix.length);
      };
      expect(parse({ url: urlOf(2048) }).success).toBe(true);
      expect(parse({ url: urlOf(2049) }).success).toBe(false);
    });
  });

  describe('test', () => {
    it('reads one observable from the configured origin only', async () => {
      const ctx = mockCtx({ meta: { total_count: 1 }, objects: [] });
      ctx.config = { url: 'https://ts.example.com/some/path?x=1' };
      await expect(test.handler(ctx)).resolves.toEqual({});
      expect(sentRequest(ctx)).toMatchObject({
        method: 'GET',
        url: 'https://ts.example.com/api/v2/intelligence/',
        params: { limit: 1 },
      });
    });

    it('fails on a rejected API key', async () => {
      const ctx = mockCtx();
      ctx.client.request.mockRejectedValue(httpError(401));
      await expect(test.handler(ctx)).rejects.toThrow(
        'connection test: Request failed with status code 401'
      );
    });
  });

  it('keeps the status and response and adds the action and the ThreatStream message', async () => {
    const ctx = mockCtx();
    const error = httpError(400, { message: 'Cannot create public investigation' });
    ctx.client.request.mockRejectedValue(error);
    const failure = await runAction('createIncident', ctx, { name: 'x' }).catch((e) => e);
    expect(failure).toBe(error);
    expect(failure.message).toBe(
      'createIncident: Request failed with status code 400: Cannot create public investigation'
    );
    expect(failure.response.status).toBe(400);
  });

  it.each([
    [
      'importObservables',
      { observables: [{ value: '198.51.100.7', type: 'ip' }], threatType: 'malware' },
    ],
    ['updateObservable', { id: 1001, confidence: 42 }],
    ['createIncident', { name: 'soar-test incident' }],
    ['updateIncident', { id: 258, status: 'closed' }],
    ['detonateFile', { fileName: 'sample.exe', fileContent: 'QUJD' }],
    ['detonateUrl', { url: 'https://example.com/login' }],
    [
      'addAssociation',
      { entityType: 'actor', entityId: 1, associatedEntityType: 'intelligence', ids: [5] },
    ],
  ])(
    'sends %s again on a repeat call, one request each, with nothing kept between calls',
    async (name, input) => {
      const ctx = mockCtx({ success: true, objects: [] });
      await runAction(name, ctx, input);
      await runAction(name, ctx, input);
      expect(ctx.client.request).toHaveBeenCalledTimes(2);
      expect(ctx.client.request.mock.calls[1][0]).toEqual(ctx.client.request.mock.calls[0][0]);
    }
  );

  it('sends a throttled request once and throws the 429', async () => {
    const ctx = mockCtx();
    ctx.client.request.mockRejectedValue(httpError(429));
    await expect(runAction('listIncidents', ctx)).rejects.toThrow(
      'listIncidents: Request failed with status code 429'
    );
    expect(ctx.client.request).toHaveBeenCalledTimes(1);
  });
});
