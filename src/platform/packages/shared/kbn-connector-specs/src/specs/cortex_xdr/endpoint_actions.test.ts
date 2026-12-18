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
});
