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
const HASH = 'a'.repeat(64);
const PATH = 'C:\\Users\\Public\\file.exe';

describe('Cortex XDR endpoint actions', () => {
  describe('getEndpoints', () => {
    it('maps every filter and the sort, and reads one page', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({
        data: { reply: { total_count: 1, result_count: 1, endpoints: [{ endpoint_id: EP }] } },
      });
      const result = await runAction(ctx, 'getEndpoints', {
        endpointIds: [EP],
        hostnames: ['host-1'],
        ipList: ['10.0.0.5'],
        platform: 'windows',
        isolate: 'unisolated',
        endpointStatus: ['connected'],
        scanStatus: ['success'],
        sortField: 'last_seen',
        sortOrder: 'ASC',
      });
      expect(sent(request)).toEqual([
        {
          url: `${BASE}/endpoints/get_endpoint`,
          body: {
            filters: [
              { field: 'endpoint_id_list', operator: 'in', value: [EP] },
              { field: 'hostname', operator: 'in', value: ['host-1'] },
              { field: 'ip_list', operator: 'in', value: ['10.0.0.5'] },
              { field: 'platform', operator: 'in', value: ['windows'] },
              { field: 'isolate', operator: 'in', value: ['unisolated'] },
              { field: 'endpoint_status', operator: 'in', value: ['connected'] },
              { field: 'scan_status', operator: 'in', value: ['success'] },
            ],
            sort: { field: 'last_seen', keyword: 'ASC' },
            search_from: 0,
            search_to: 100,
          },
        },
      ]);
      expect(result).toEqual({
        nextSearchFrom: null,
        reply: { total_count: 1, result_count: 1, endpoints: [{ endpoint_id: EP }] },
      });
    });

    it('returns nextSearchFrom when the tenant has more endpoints', async () => {
      const { ctx, request } = createContext();
      const endpoints = Array.from({ length: 50 }, (_, i) => ({ endpoint_id: `e${i}` }));
      request.mockResolvedValueOnce({ data: { reply: { total_count: 450, endpoints } } });
      const result = await runAction(ctx, 'getEndpoints', { searchFrom: 100, maxResults: 50 });
      expect(sent(request).map(({ body }) => body)).toEqual([
        { filters: [], search_from: 100, search_to: 150 },
      ]);
      expect(result).toMatchObject({ nextSearchFrom: 150 });
    });

    it.each([
      ['maxResults above 100', { maxResults: 101 }],
      ['more than 100 endpoint ids', { endpointIds: Array(101).fill(EP) }],
      ['an unknown connection status', { endpointStatus: ['online'] }],
    ])('rejects %s', (_case, input) => {
      expect(CortexXdr.actions.getEndpoints.input.safeParse(input).success).toBe(false);
    });
  });

  it('getPolicy reads the policy of one endpoint', async () => {
    const { ctx, request } = createContext();
    request.mockResolvedValueOnce({ data: { reply: { policy_name: 'Default' } } });
    await expect(runAction(ctx, 'getPolicy', { endpointId: EP })).resolves.toEqual({
      reply: { policy_name: 'Default' },
    });
    expect(sent(request)).toEqual([
      { url: `${BASE}/endpoints/get_policy`, body: { endpoint_id: EP } },
    ]);
  });

  describe('getQuarantineStatus', () => {
    it('sends the single-file form as files[0], with the path', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({ data: { reply: [{ status: true }] } });
      await runAction(ctx, 'getQuarantineStatus', {
        endpointId: EP,
        fileHash: HASH,
        filePath: PATH,
      });
      expect(sent(request)).toEqual([
        {
          url: `${BASE}/quarantine/status`,
          body: { files: [{ endpoint_id: EP, file_hash: HASH, file_path: PATH }] },
        },
      ]);
    });

    it('rejects a mix of the single-file form and files', () => {
      const file = { endpointId: EP, fileHash: HASH, filePath: PATH };
      const input = { ...file, files: [file] };
      expect(CortexXdr.actions.getQuarantineStatus.input.safeParse(input).success).toBe(false);
    });

    it('rejects the single-file form without filePath, which Cortex XDR requires', () => {
      const result = CortexXdr.actions.getQuarantineStatus.input.safeParse({
        endpointId: EP,
        fileHash: HASH,
      });
      expect(result.error?.issues.map(({ message }) => message)).toEqual([
        'Give either endpointId, fileHash and filePath, or files[]',
      ]);
    });

    it('rejects a file in files without filePath', () => {
      const result = CortexXdr.actions.getQuarantineStatus.input.safeParse({
        files: [{ endpointId: EP, fileHash: HASH }],
      });
      expect(result.error?.issues.map(({ path }) => path)).toEqual([['files', 0, 'filePath']]);
    });
  });

  it('getDeviceControlViolations maps the filters and keeps the total', async () => {
    const { ctx, request } = createContext();
    request.mockResolvedValueOnce({
      data: { reply: { total_count: 1, violations: [{ violation_id: 1 }] } },
    });
    const result = await runAction(ctx, 'getDeviceControlViolations', {
      hostnames: ['host-1'],
      timestampFrom: 1,
      timestampTo: 2,
    });
    expect(sent(request)[0].body).toEqual({
      filters: [
        { field: 'hostname', operator: 'in', value: ['host-1'] },
        { field: 'timestamp', operator: 'gte', value: 1 },
        { field: 'timestamp', operator: 'lte', value: 2 },
      ],
      search_from: 0,
      search_to: 100,
    });
    expect(result).toEqual({
      nextSearchFrom: null,
      reply: { total_count: 1, result_count: 1, violations: [{ violation_id: 1 }] },
    });
  });
  describe.each([
    ['isolateEndpoint', '/endpoints/isolate', 'AGENT_ISOLATED', 'AGENT_UNISOLATED'],
    ['unisolateEndpoint', '/endpoints/unisolate', 'AGENT_UNISOLATED', 'AGENT_ISOLATED'],
  ])('%s', (action, path, targetState, otherState) => {
    const lookup = (endpoints: unknown[]) => ({
      data: { reply: { total_count: endpoints.length, endpoints } },
    });

    it('reads the ids in one page, skips those in the target state and lists unknown ids', async () => {
      const { ctx, request } = createContext();
      request
        .mockResolvedValueOnce(
          lookup([
            { endpoint_id: 'e1', is_isolated: otherState },
            { endpoint_id: 'e2', is_isolated: targetState },
          ])
        )
        .mockResolvedValueOnce({
          data: { reply: { action_id: '1234567890123456', endpoints_count: 1 } },
        });
      const result = await runAction(ctx, action, { endpointIds: ['e1', 'e2', 'e3'], caseId: '7' });
      expect(sent(request)).toEqual([
        {
          url: `${BASE}/endpoints/get_endpoint`,
          body: {
            filters: [{ field: 'endpoint_id_list', operator: 'in', value: ['e1', 'e2', 'e3'] }],
            search_from: 0,
            search_to: 100,
          },
        },
        {
          url: `${BASE}${path}`,
          body: {
            filters: [{ field: 'endpoint_id_list', operator: 'in', value: ['e1'] }],
            incident_id: '7',
          },
        },
      ]);
      expect(result).toEqual({
        reply: { action_id: '1234567890123456', endpoints_count: 1 },
        requested: ['e1'],
        skipped: ['e2'],
        notFound: ['e3'],
      });
    });

    it('sends nothing when every known id is already in the target state', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce(lookup([{ endpoint_id: 'e1', is_isolated: targetState }]));
      await expect(runAction(ctx, action, { endpointIds: ['e1', 'e9'] })).resolves.toEqual({
        reply: null,
        requested: [],
        skipped: ['e1'],
        notFound: ['e9'],
      });
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('fails when none of the ids is known', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce(lookup([]));
      await expect(runAction(ctx, action, { endpointIds: ['e8', 'e9'] })).rejects.toThrow(
        `${action} found none of the endpoint ids: e8, e9`
      );
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('takes at most one lookup page of ids', () => {
      const parse = (endpointIds: string[]) =>
        CortexXdr.actions[action].input.parse({ endpointIds });
      expect(() => parse(Array.from({ length: 100 }, (_, i) => `e${i}`))).not.toThrow();
      expect(() => parse(Array.from({ length: 101 }, (_, i) => `e${i}`))).toThrow('<=100 items');
      expect(() => parse([])).toThrow('>=1 items');
    });

    it('says a request without an answer may already have been dispatched', async () => {
      const { ctx, request } = createContext();
      request
        .mockResolvedValueOnce(lookup([{ endpoint_id: 'e1', is_isolated: otherState }]))
        .mockRejectedValueOnce(
          Object.assign(new Error('timeout of 60000ms exceeded'), {
            isAxiosError: true,
            code: 'ECONNABORTED',
          })
        );
      await expect(runAction(ctx, action, { endpointIds: ['e1'] })).rejects.toThrow(
        `${action} may already have been dispatched: Cortex XDR did not answer (ECONNABORTED). Check getEndpoints (is_isolated) or getActionStatus before sending it again.`
      );
      expect(request).toHaveBeenCalledTimes(2);
    });
  });

  describe('getActionStatus', () => {
    it('sends the action id as a JSON integer', async () => {
      const { ctx, request } = createContext();
      const reply = { data: { [EP]: 'COMPLETED_SUCCESSFULLY' } };
      request.mockResolvedValueOnce({ data: { reply } });
      await expect(
        runAction(ctx, 'getActionStatus', { actionId: '9007199254740991' })
      ).resolves.toEqual({ reply });
      expect(sent(request)).toEqual([
        {
          url: `${BASE}/actions/get_action_status`,
          body: { group_action_id: 9007199254740991 },
        },
      ]);
    });

    it('refuses an id above 9007199254740991 instead of rounding it', () => {
      expect(() =>
        CortexXdr.actions.getActionStatus.input.parse({ actionId: '9007199254740992' })
      ).toThrow('getActionStatus takes action ids up to 9007199254740991');
    });
  });

  describe.each([
    ['scanEndpoint', '/endpoints/scan'],
    ['cancelScan', '/endpoints/abort_scan'],
  ])('%s', (action, path) => {
    it('targets exactly the given endpoints and returns the vendor answer', async () => {
      const { ctx, request } = createContext();
      const reply = { action_id: '1234567890123456', endpoints_count: 2 };
      request.mockResolvedValueOnce({ data: { reply } });
      await expect(runAction(ctx, action, { endpointIds: [EP, 'e2'] })).resolves.toEqual({
        reply,
      });
      expect(sent(request)).toEqual([
        {
          url: `${BASE}${path}`,
          body: { filters: [{ field: 'endpoint_id_list', operator: 'in', value: [EP, 'e2'] }] },
        },
      ]);
    });

    it('refuses an empty endpoint list, so the scan-all value is never sent', () => {
      expect(() => CortexXdr.actions[action].input.parse({ endpointIds: [] })).toThrow('>=1 items');
      expect(() => CortexXdr.actions[action].input.parse({ endpointIds: 'all' })).toThrow();
    });
  });

  describe.each([
    ['addEndpointTag', '/tags/agents/assign'],
    ['removeEndpointTag', '/tags/agents/remove'],
  ])('%s', (action, path) => {
    it('sends the tag with the endpoint filter and reports success', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({ data: true });
      await expect(runAction(ctx, action, { endpointIds: [EP], tag: 'triage' })).resolves.toEqual({
        success: true,
        tag: 'triage',
        endpointIds: [EP],
      });
      expect(sent(request)).toEqual([
        {
          url: `${BASE}${path}`,
          body: {
            filters: [{ field: 'endpoint_id_list', operator: 'in', value: [EP] }],
            tag: 'triage',
          },
        },
      ]);
    });

    it('fails with the vendor message when the change is not confirmed', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({
        data: { reply: { err_code: 500, err_msg: 'tag rejected' } },
      });
      await expect(runAction(ctx, action, { endpointIds: [EP], tag: 'triage' })).rejects.toThrow(
        `${action}: Cortex XDR did not confirm the change: tag rejected`
      );
    });
  });
});
