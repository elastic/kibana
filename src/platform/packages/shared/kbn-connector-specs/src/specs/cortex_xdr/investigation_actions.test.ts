/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { CortexXdr } from './cortex_xdr';

const BASE = 'https://api-mytenant.xdr.us.paloaltonetworks.com/public_api/v1';

const createContext = () => {
  const request = jest.fn();
  const ctx = {
    client: { request },
    config: { apiUrl: 'https://api-mytenant.xdr.us.paloaltonetworks.com' },
    log: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, request };
};

const runAction = (ctx: ActionContext, name: string, input: unknown) => {
  const action = CortexXdr.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

/** The URL and request_data of each call, in order. */
const sent = (request: jest.Mock) =>
  request.mock.calls.map(([config]) => ({ url: config.url, body: config.data?.request_data }));

const EP = 'aeec6a2cc92e46fab3b6f621722e9916';

describe('Cortex XDR investigation actions', () => {
  it('getScripts sends each boolean filter as a list of strings, for true and for false', async () => {
    const { ctx, request } = createContext();
    request.mockResolvedValueOnce({ data: { reply: { scripts: [] } } });
    await runAction(ctx, 'getScripts', {
      names: ['collect'],
      windowsSupported: true,
      linuxSupported: false,
      macosSupported: true,
      isHighRisk: false,
    });
    expect(sent(request)).toEqual([
      {
        url: `${BASE}/scripts/get_scripts`,
        body: {
          filters: [
            { field: 'name', operator: 'in', value: ['collect'] },
            { field: 'windows_supported', operator: 'in', value: ['true'] },
            { field: 'linux_supported', operator: 'in', value: ['false'] },
            { field: 'macos_supported', operator: 'in', value: ['true'] },
            { field: 'is_high_risk', operator: 'in', value: ['false'] },
          ],
        },
      },
    ]);
  });

  describe('XQL', () => {
    it('runXqlQuery sends a relative time frame and returns the query id', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({ data: { reply: 'q_123' } });
      await expect(
        runAction(ctx, 'runXqlQuery', {
          query: 'dataset = xdr_data | limit 1',
          relativeTime: 3600000,
        })
      ).resolves.toEqual({ queryId: 'q_123', reply: 'q_123' });
      expect(sent(request)).toEqual([
        {
          url: `${BASE}/xql/start_xql_query`,
          body: { query: 'dataset = xdr_data | limit 1', timeframe: { relativeTime: 3600000 } },
        },
      ]);
    });

    it.each([
      ['both time forms', { query: 'x', relativeTime: 1, fromTime: 1, toTime: 2 }],
      ['fromTime alone', { query: 'x', fromTime: 1 }],
      ['fromTime after toTime', { query: 'x', fromTime: 5, toTime: 2 }],
    ])('runXqlQuery rejects %s', (_case, input) => {
      expect(CortexXdr.actions.runXqlQuery.input.safeParse(input).success).toBe(false);
    });

    it('getXqlResults defaults to pending_flag true and json', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({ data: { reply: { status: 'PENDING' } } });
      await expect(runAction(ctx, 'getXqlResults', { queryId: 'q_123' })).resolves.toEqual({
        reply: { status: 'PENDING' },
      });
      expect(sent(request)[0].body).toEqual({
        query_id: 'q_123',
        pending_flag: true,
        format: 'json',
      });
    });
  });

  it('getIndicators filters with EQ and returns one page with nextSearchFrom', async () => {
    const { ctx, request } = createContext();
    request.mockResolvedValueOnce({
      data: { objects_count: 3, objects_type: 'IOC', objects: [{ rule_id: 1 }, { rule_id: 2 }] },
    });
    const result = await runAction(ctx, 'getIndicators', {
      indicator: 'evil.example',
      type: 'domain_name',
      severity: 'SEV_050_CRITICAL',
      maxResults: 2,
    });
    expect(sent(request)).toEqual([
      {
        url: `${BASE}/indicators/get`,
        body: {
          filters: [
            { field: 'indicator', operator: 'EQ', value: 'evil.example' },
            { field: 'type', operator: 'EQ', value: 'domain_name' },
            { field: 'severity', operator: 'EQ', value: 'SEV_050_CRITICAL' },
          ],
          search_from: 0,
          search_to: 2,
        },
      },
    ]);
    expect(result).toEqual({
      nextSearchFrom: 2,
      objects_count: 3,
      objects_type: 'IOC',
      objects: [{ rule_id: 1 }, { rule_id: 2 }],
    });
  });

  describe('getAuditLogs', () => {
    it.each([
      ['management', '/audits/management_logs', { emails: ['a@example.com'] }, 'email'],
      ['agent', '/audits/agents_reports', { endpointIds: [EP] }, 'endpoint_id'],
    ])('reads the %s log', async (logType, route, extra, field) => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({ data: { reply: { total_count: 0, data: [] } } });
      await runAction(ctx, 'getAuditLogs', { logType, timestampFrom: 5, ...extra });
      const [{ url, body }] = sent(request);
      expect(url).toBe(`${BASE}${route}`);
      expect(body.filters).toEqual([
        { field: 'timestamp', operator: 'gte', value: 5 },
        { field, operator: 'in', value: Object.values(extra)[0] },
      ]);
    });

    it('keeps each filter to its own log', () => {
      const schema = CortexXdr.actions.getAuditLogs.input;
      expect(schema.safeParse({ logType: 'agent', emails: ['a@example.com'] }).success).toBe(false);
      expect(schema.safeParse({ logType: 'management', endpointIds: [EP] }).success).toBe(false);
    });
  });

  it('getRiskyUsers sends an empty body and sorts by score, highest first', async () => {
    const { ctx, request } = createContext();
    request.mockResolvedValueOnce({
      data: { reply: [{ id: 'a', score: 2 }, { id: 'b', score: 9 }, { id: 'c' }] },
    });
    await expect(runAction(ctx, 'getRiskyUsers', {})).resolves.toEqual({
      reply: [{ id: 'b', score: 9 }, { id: 'a', score: 2 }, { id: 'c' }],
    });
    expect(request.mock.calls[0][0]).toEqual({
      method: 'POST',
      url: `${BASE}/get_risky_users`,
      data: {},
    });
  });
  describe('runScript', () => {
    it('runs the script on the given endpoints and returns the action id as a string', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({
        data: { reply: { action_id: 4521, endpoints_count: 1, status: 1 } },
      });
      const result = await runAction(ctx, 'runScript', {
        scriptUid: 'a1b2',
        endpointIds: [EP],
        parameters: { path: '/tmp', depth: 2 },
        caseId: '7',
      });
      expect(sent(request)).toEqual([
        {
          url: `${BASE}/scripts/run_script`,
          body: {
            script_uid: 'a1b2',
            filters: [{ field: 'endpoint_id_list', operator: 'in', value: [EP] }],
            parameters_values: { path: '/tmp', depth: 2 },
            timeout: 600,
            incident_id: '7',
          },
        },
      ]);
      expect(result).toEqual({
        reply: { action_id: 4521, endpoints_count: 1, status: 1 },
        actionId: '4521',
      });
    });

    it('keeps a string action id unchanged and sends empty parameters_values without parameters', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({ data: { reply: { action_id: '9007199254740993' } } });
      await expect(
        runAction(ctx, 'runScript', { scriptUid: 'a1b2', endpointIds: [EP] })
      ).resolves.toMatchObject({ actionId: '9007199254740993' });
      expect(sent(request)[0].body).toMatchObject({ parameters_values: {} });
    });

    it('refuses more than 50 parameters', () => {
      const parameters = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`p${i}`, i]));
      expect(() =>
        CortexXdr.actions.runScript.input.parse({ scriptUid: 'a', endpointIds: [EP], parameters })
      ).toThrow('At most 50 parameters');
    });
  });

  it('getScriptResults sends the action id as a string, never rounded', async () => {
    const { ctx, request } = createContext();
    request.mockResolvedValueOnce({ data: { reply: { script_name: 'collect', results: [] } } });
    await runAction(ctx, 'getScriptResults', { actionId: '9007199254740993' });
    expect(sent(request)).toEqual([
      {
        url: `${BASE}/scripts/get_script_execution_results`,
        body: { action_id: '9007199254740993' },
      },
    ]);
  });

  describe('insertIndicators', () => {
    it('sends the indicators to insert_jsons with validate and the vendor field names', async () => {
      const { ctx, request } = createContext();
      const refused = [{ indicator: '1.2.3', error: 'invalid IP' }];
      request.mockResolvedValueOnce({
        data: { reply: { success: true, validation_errors: refused } },
      });
      const result = await runAction(ctx, 'insertIndicators', {
        indicators: [
          {
            indicator: 'evil.example',
            type: 'DOMAIN_NAME',
            severity: 'HIGH',
            expirationDate: 1735689600000,
            comment: 'from case 7',
            reputation: 'BAD',
            reliability: 'B',
          },
          { indicator: '1.2.3', type: 'IP', severity: 'LOW' },
        ],
      });
      expect(request.mock.calls[0][0]).toMatchObject({
        url: `${BASE}/indicators/insert_jsons`,
        data: {
          request_data: [
            {
              indicator: 'evil.example',
              type: 'DOMAIN_NAME',
              severity: 'HIGH',
              expiration_date: 1735689600000,
              comment: 'from case 7',
              reputation: 'BAD',
              reliability: 'B',
            },
            { indicator: '1.2.3', type: 'IP', severity: 'LOW' },
          ],
          validate: true,
        },
      });
      expect(result).toEqual({ success: true, validation_errors: refused });
    });

    it('fails when Cortex XDR refused every indicator', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({
        data: {
          reply: { success: false, validation_errors: [{ indicator: '1.2.3', error: 'x' }] },
        },
      });
      await expect(
        runAction(ctx, 'insertIndicators', {
          indicators: [{ indicator: '1.2.3', type: 'IP', severity: 'LOW' }],
        })
      ).rejects.toThrow(
        'insertIndicators: Cortex XDR did not confirm the change: [{"indicator":"1.2.3","error":"x"}]'
      );
    });

    it('says no indicator was accepted when Cortex XDR refuses without validation errors', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({ data: { reply: { success: false, validation_errors: [] } } });
      await expect(
        runAction(ctx, 'insertIndicators', {
          indicators: [{ indicator: '1.2.3.4', type: 'IP', severity: 'LOW' }],
        })
      ).rejects.toThrow(
        new Error(
          'insertIndicators: Cortex XDR did not confirm the change: no indicator was accepted'
        )
      );
    });

    it('refuses an indicator without severity or with a type insert_jsons does not take', () => {
      const parse = (indicator: unknown) =>
        CortexXdr.actions.insertIndicators.input.parse({ indicators: [indicator] });
      expect(() => parse({ indicator: 'a.example', type: 'DOMAIN_NAME' })).toThrow('severity');
      expect(() => parse({ indicator: '/tmp/a', type: 'PATH', severity: 'LOW' })).toThrow('type');
    });
  });
});
