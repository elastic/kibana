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

const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data, headers: {} },
  });

const EP = 'aeec6a2cc92e46fab3b6f621722e9916';
const HASH = 'a'.repeat(64);
const ACTION_ID = '9007199254740993';

describe('Cortex XDR file actions', () => {
  describe('quarantineFile', () => {
    it('sends the endpoint filter, the path and the hash', async () => {
      const { ctx, request } = createContext();
      const reply = { action_id: ACTION_ID, status: 1, endpoints_count: 1 };
      request.mockResolvedValueOnce({ data: { reply } });
      const result = await runAction(ctx, 'quarantineFile', {
        endpointIds: [EP],
        filePath: 'C:\\Temp\\evil.exe',
        fileHash: HASH,
      });
      expect(sent(request)).toEqual([
        {
          url: `${BASE}/endpoints/quarantine`,
          body: {
            filters: [{ field: 'endpoint_id_list', operator: 'in', value: [EP] }],
            file_path: 'C:\\Temp\\evil.exe',
            file_hash: HASH,
          },
        },
      ]);
      expect(result).toEqual({ reply });
    });

    it('refuses an empty endpoint list, so no call targets every endpoint', () => {
      expect(() =>
        CortexXdr.actions.quarantineFile.input.parse({
          endpointIds: [],
          filePath: '/tmp/x',
          fileHash: HASH,
        })
      ).toThrow('>=1 items');
    });

    it('says a 5xx answer may already have been dispatched and names what to check', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValueOnce(
        httpError(500, { reply: { err_msg: 'No suitable agent found' } })
      );
      const error = await runAction(ctx, 'quarantineFile', {
        endpointIds: [EP],
        filePath: '/tmp/x',
        fileHash: HASH,
      }).catch((e) => e);
      expect(error.message).toBe(
        'Cortex XDR request to /endpoints/quarantine failed (HTTP 500): No suitable agent found. The request may already have been dispatched: check getQuarantineStatus or getActionStatus before sending it again.'
      );
      expect(error.response.status).toBe(500);
      expect(request).toHaveBeenCalledTimes(1);
    });
  });

  describe('restoreFile', () => {
    it('restores on the one endpoint given, with the case id as an integer', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({ data: { reply: { action_id: ACTION_ID } } });
      await runAction(ctx, 'restoreFile', { endpointId: EP, fileHash: HASH, caseId: 42 });
      expect(sent(request)).toEqual([
        {
          url: `${BASE}/endpoints/restore`,
          body: { file_hash: HASH, endpoint_id: EP, incident_id: 42 },
        },
      ]);
    });

    it('requires endpointId, so the tenant-wide restore is never sent', () => {
      expect(() => CortexXdr.actions.restoreFile.input.parse({ fileHash: HASH })).toThrow(
        'endpointId'
      );
    });
  });

  describe.each([
    ['blocklistFiles', '/hash_exceptions/blocklist'],
    ['allowlistFiles', '/hash_exceptions/allowlist'],
  ])('%s', (action, path) => {
    it('sends the hashes, the comment and the case id and reports the count', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({ data: true });
      const result = await runAction(ctx, action, {
        hashList: [HASH, 'b'.repeat(64)],
        comment: 'case 42',
        caseId: 42,
      });
      expect(sent(request)).toEqual([
        {
          url: `${BASE}${path}`,
          body: { hash_list: [HASH, 'b'.repeat(64)], comment: 'case 42', incident_id: 42 },
        },
      ]);
      expect(result).toEqual({ success: true, hashCount: 2 });
    });

    it('fails when Cortex XDR does not answer true', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({ data: false });
      await expect(runAction(ctx, action, { hashList: [HASH] })).rejects.toThrow(
        `${action}: Cortex XDR did not confirm the change: false`
      );
    });

    it('refuses a value that is not a SHA256', () => {
      expect(() => CortexXdr.actions[action].input.parse({ hashList: ['abc'] })).toThrow(
        'Enter a SHA256 hash'
      );
    });
  });

  describe('retrieveFile', () => {
    it('sends only the path lists that were given, with the endpoint filter', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({ data: { reply: { action_id: ACTION_ID, status: 1 } } });
      const result = await runAction(ctx, 'retrieveFile', {
        endpointIds: [EP],
        windowsPaths: ['C:\\a.txt'],
        linuxPaths: [],
        caseId: '7',
      });
      expect(sent(request)).toEqual([
        {
          url: `${BASE}/endpoints/file_retrieval`,
          body: {
            filters: [{ field: 'endpoint_id_list', operator: 'in', value: [EP] }],
            files: { windows: ['C:\\a.txt'] },
            incident_id: '7',
          },
        },
      ]);
      expect(result).toEqual({ reply: { action_id: ACTION_ID, status: 1 } });
    });

    it('refuses a call without paths and one with more than 20 paths', () => {
      const parse = (input: unknown) => CortexXdr.actions.retrieveFile.input.parse(input);
      expect(() => parse({ endpointIds: [EP] })).toThrow('Give 1 to 20 paths in total');
      expect(() =>
        parse({
          endpointIds: [EP],
          windowsPaths: Array(10).fill('C:\\a'),
          linuxPaths: Array(11).fill('/a'),
        })
      ).toThrow('Give 1 to 20 paths in total');
    });
  });

  describe('getRetrievedFileDetails', () => {
    it('returns the download route per endpoint and downloads nothing', async () => {
      const { ctx, request } = createContext();
      const data = { [EP]: '/public_api/v1/download/abc123', other: '' };
      request.mockResolvedValueOnce({ data: { reply: { data } } });
      const result = await runAction(ctx, 'getRetrievedFileDetails', {
        actionId: '9007199254740991',
      });
      expect(sent(request)).toEqual([
        {
          url: `${BASE}/actions/file_retrieval_details`,
          body: { group_action_id: 9007199254740991 },
        },
      ]);
      expect(result).toEqual({
        ready: true,
        files: [
          { endpointId: EP, downloadPath: '/public_api/v1/download/abc123' },
          { endpointId: 'other', downloadPath: null },
        ],
      });
    });

    it('is not ready while no endpoint has a route', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({ data: { reply: { data: {} } } });
      await expect(
        runAction(ctx, 'getRetrievedFileDetails', { actionId: 12 })
      ).resolves.toMatchObject({ ready: false, files: [] });
      expect(sent(request)[0].body).toEqual({ group_action_id: 12 });
    });

    it('refuses an id above 9007199254740991 instead of rounding it', () => {
      expect(() =>
        CortexXdr.actions.getRetrievedFileDetails.input.parse({ actionId: ACTION_ID })
      ).toThrow('getRetrievedFileDetails takes action ids up to 9007199254740991');
    });
  });
});
