/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import type { ActionContext, ConnectorTest } from '../../connector_spec';
import { getRestUrl, scRequest } from './client';
import { TenableSc } from './tenable_sc';
import { REST, mockCtx, scHttpError, scResponse, sentRequests } from './test_helpers';
import {
  AcceptRiskInputSchema,
  ListScanResultsInputSchema,
  SearchAssetsInputSchema,
  SearchVulnerabilitiesInputSchema,
} from './types';

const runTest = (ctx: ActionContext) => (TenableSc.test as ConnectorTest).handler(ctx);

const NOT_AGENT_TOOLS = [
  'acceptRisk',
  'applyAcceptRiskRules',
  'deleteAcceptRiskRule',
  'launchScan',
];

describe('Tenable Security Center connector', () => {
  describe('metadata', () => {
    it('is available in Agent Builder and Workflows with the Security Center API key auth', () => {
      expect(TenableSc.metadata.id).toBe('.tenable_sc');
      expect(TenableSc.metadata.displayName).toBe('Tenable Security Center');
      expect(TenableSc.metadata.isTechnicalPreview).toBe(true);
      expect([...(TenableSc.metadata.supportedFeatureIds ?? [])].sort()).toEqual([
        'agentBuilder',
        'workflows',
      ]);
      expect(TenableSc.auth?.types).toMatchObject([
        { type: 'api_key_header_with_tls', defaults: { headerField: 'x-apikey' } },
      ]);
    });

    it('offers fifteen actions and keeps every state-changing one away from agents', () => {
      const actions = TenableSc.actions;
      expect(Object.keys(actions)).toHaveLength(15);
      const notTools = Object.entries(actions)
        .filter(([, action]) => action.isTool === false)
        .map(([name]) => name)
        .sort();
      expect(notTools).toEqual(NOT_AGENT_TOOLS);
      expect(actions.launchScan.scope).toBe('write');
      expect(actions.acceptRisk.scope).toBe('write');
      expect(actions.deleteAcceptRiskRule.scope).toBe('destroy');
      expect(actions.applyAcceptRiskRules.scope).toBe('write');
      for (const [name, action] of Object.entries(actions)) {
        if (!NOT_AGENT_TOOLS.includes(name))
          expect({ name, scope: action.scope }).toEqual({ name, scope: 'read' });
      }
    });
  });

  describe('configuration', () => {
    const schema = TenableSc.schema as NonNullable<typeof TenableSc.schema>;

    it('takes an https server address and nothing else', () => {
      expect(schema.safeParse({ url: 'https://sc.example.com' }).success).toBe(true);
      expect(schema.safeParse({ url: 'http://sc.example.com' }).success).toBe(false);
      expect(schema.safeParse({ url: 'http://localhost:8443' }).success).toBe(false);
      expect(schema.safeParse({ url: 'https://sc.example.com', extra: 1 }).success).toBe(false);
      const longUrl = (length: number) =>
        `https://sc.example.com/${'a'.repeat(length - 'https://sc.example.com/'.length)}`;
      expect(schema.safeParse({ url: longUrl(2048) }).success).toBe(true);
      expect(schema.safeParse({ url: longUrl(2049) }).success).toBe(false);
    });

    it('adds /rest to the origin of the server address', () => {
      expect(getRestUrl(mockCtx())).toBe(REST);
      expect(getRestUrl(mockCtx({ config: { url: 'https://sc.example.com:8443/' } }))).toBe(
        'https://sc.example.com:8443/rest'
      );
    });
  });

  describe('connection test', () => {
    it('reads the current user and reports its name', async () => {
      const ctx = mockCtx({
        request: jest.fn().mockResolvedValue(scResponse({ id: '5', username: 'analyst' })),
      });
      await expect(runTest(ctx)).resolves.toEqual({ username: 'analyst' });
      expect(sentRequests(ctx)).toEqual([
        expect.objectContaining({
          method: 'GET',
          url: `${REST}/currentUser`,
          headers: { Accept: 'application/json' },
          params: { fields: 'id,username' },
        }),
      ]);
    });

    it('fails with the status and the vendor message when the keys are refused, keeping the response', async () => {
      const ctx = mockCtx({
        request: jest.fn().mockRejectedValue(scHttpError(403, 74, 'API Key login denied.\n')),
      });
      const error = await runTest(ctx).catch((e) => e);
      expect(error.message).toBe('connection test failed (HTTP 403): API Key login denied.');
      expect(error.response.status).toBe(403);
    });
  });

  describe('request client', () => {
    it('never follows a redirect, so the x-apikey header stays on the configured server', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(scResponse([])) });
      await scRequest(ctx, { action: 'listScans', method: 'GET', path: '/scan' });
      expect(sentRequests(ctx)[0]).toMatchObject({ url: `${REST}/scan`, maxRedirects: 0 });
    });

    it('fails a 200 answer whose error_code is not 0 with the vendor message', async () => {
      const ctx = mockCtx({
        request: jest.fn().mockResolvedValue({
          status: 200,
          data: { response: '', error_code: 143, error_msg: 'Invalid filter.' },
        }),
      });
      await expect(
        scRequest(ctx, { action: 'getPlugin', method: 'GET', path: '/plugin/1' })
      ).rejects.toThrow('Tenable Security Center getPlugin failed: Invalid filter.');
    });

    it('rethrows a request that never got an answer as it is, once', async () => {
      const hangUp = new Error('socket hang up');
      const ctx = mockCtx({ request: jest.fn().mockRejectedValue(hangUp) });
      await expect(
        scRequest(ctx, { action: 'listScans', method: 'GET', path: '/scan' })
      ).rejects.toBe(hangUp);
      expect(ctx.client.request).toHaveBeenCalledTimes(1);
    });

    it('rethrows the axios error of a refused call once, with the action, the status, the vendor message and the whole response', async () => {
      const refused = scHttpError(429, 0, 'Too many requests.');
      refused.response.headers = { 'retry-after': '30' };
      const ctx = mockCtx({ request: jest.fn().mockRejectedValue(refused) });
      const error = await scRequest<never>(ctx, {
        action: 'listScans',
        method: 'GET',
        path: '/scan',
      }).catch((e: unknown) => e);
      expect(error).toBe(refused);
      expect(refused.message).toBe('listScans failed (HTTP 429): Too many requests.');
      expect(refused.response.headers['retry-after']).toBe('30');
      expect(refused.response.data.error_msg).toBe('Too many requests.');
      expect(ctx.client.request).toHaveBeenCalledTimes(1);
    });

    it('names the action and the status of a server error that carries no vendor message', async () => {
      const serverError = Object.assign(new Error('Request failed with status code 503'), {
        isAxiosError: true,
        response: { status: 503, headers: {}, data: '' },
      });
      const ctx = mockCtx({ request: jest.fn().mockRejectedValue(serverError) });
      await expect(
        scRequest(ctx, { action: 'listScans', method: 'GET', path: '/scan' })
      ).rejects.toThrow(/^listScans failed \(HTTP 503\)$/);
    });
  });
});

describe('optional inputs', () => {
  // The Workflows editor builds its step schema with z.toJSONSchema; a zod default on a field of a refined object
  // is listed as required there, so these inputs carry no zod default (the handlers apply it).
  it.each([
    ['searchAssets', SearchAssetsInputSchema, ['limit', 'startOffset']],
    [
      'searchVulnerabilities',
      SearchVulnerabilitiesInputSchema,
      ['limit', 'startOffset', 'includeFixed'],
    ],
    ['listScanResults', ListScanResultsInputSchema, ['limit']],
    ['acceptRisk', AcceptRiskInputSchema, ['port', 'protocol', 'expires']],
  ])('%s does not list its optional inputs as required', (_name, schema, optional) => {
    const { required = [] } = z.toJSONSchema(schema, { target: 'draft-7', unrepresentable: 'any' });
    expect(required).not.toEqual(
      expect.arrayContaining([expect.stringMatching(optional.join('|'))])
    );
  });
});
