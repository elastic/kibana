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

describe('Cortex XDR case actions', () => {
  it('getCases maps the filters and the sort and keeps the vendor counts', async () => {
    const { ctx, request } = createContext();
    request.mockResolvedValueOnce({
      data: { reply: { TOTAL_COUNT: 40, FILTER_COUNT: 1, DATA: [{ case_id: 3 }] } },
    });
    const result = await runAction(ctx, 'getCases', {
      caseId: 3,
      status: ['New'],
      severity: ['high', 'critical'],
      createdAfter: 1,
      createdBefore: 2,
      modifiedAfter: 3,
      modifiedBefore: 4,
      sortField: 'creation_time',
      sortOrder: 'asc',
    });
    expect(sent(request)).toEqual([
      {
        url: `${BASE}/case/search`,
        body: {
          filters: [
            { field: 'case_id', operator: 'in', value: [3] },
            { field: 'status_progress', operator: 'in', value: ['New'] },
            { field: 'severity', operator: 'in', value: ['high', 'critical'] },
            { field: 'creation_time', operator: 'gte', value: 1 },
            { field: 'creation_time', operator: 'lte', value: 2 },
            { field: 'modification_time', operator: 'gte', value: 3 },
            { field: 'modification_time', operator: 'lte', value: 4 },
          ],
          sort: { field: 'creation_time', keyword: 'asc' },
          search_from: 0,
          search_to: 100,
        },
      },
    ]);
    expect(result).toEqual({
      nextSearchFrom: null,
      reply: { TOTAL_COUNT: 40, FILTER_COUNT: 1, DATA: [{ case_id: 3 }] },
    });
  });

  it.each(['getCases', 'getIssues'])('%s rejects sortOrder without sortField', (name) => {
    const result = CortexXdr.actions[name].input.safeParse({ sortOrder: 'asc' });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('sortOrder needs sortField');
  });

  describe('getCaseDetails', () => {
    it('combines the case, its artifacts and its issues', async () => {
      const { ctx, request } = createContext();
      request
        .mockResolvedValueOnce({ data: { reply: { DATA: [{ case_id: 9, issue_ids: [1, 2] }] } } })
        .mockResolvedValueOnce({ data: [{ case_id: 9, file_artifacts: { DATA: [] } }] })
        .mockResolvedValueOnce({ data: { reply: { DATA: [{ id: 1 }, { id: 2 }] } } });
      const result = await runAction(ctx, 'getCaseDetails', { caseId: 9 });
      expect(sent(request)).toEqual([
        {
          url: `${BASE}/case/search`,
          body: {
            filters: [{ field: 'case_id', operator: 'in', value: [9] }],
            search_from: 0,
            search_to: 1,
          },
        },
        { url: `${BASE}/case/artifacts/9/`, body: undefined },
        {
          url: `${BASE}/issue/search`,
          body: {
            filters: [{ field: 'id', operator: 'in', value: [1, 2] }],
            search_from: 0,
            search_to: 100,
          },
        },
      ]);
      expect(result).toEqual({
        found: true,
        case: { case_id: 9, issue_ids: [1, 2] },
        artifacts: { case_id: 9, file_artifacts: { DATA: [] } },
        issues: [{ id: 1 }, { id: 2 }],
        issuesTruncated: false,
        errors: [],
      });
    });

    it('returns found false for an unknown case without further requests', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValueOnce({ data: { reply: { DATA: [] } } });
      await expect(runAction(ctx, 'getCaseDetails', { caseId: 5 })).resolves.toEqual({
        found: false,
        caseId: 5,
      });
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('lists a part it could not read in errors and keeps the rest', async () => {
      const { ctx, request } = createContext();
      request
        .mockResolvedValueOnce({ data: { reply: { DATA: [{ case_id: 9, issue_ids: [1] }] } } })
        .mockRejectedValueOnce(httpError(403, { reply: { err_msg: 'no view' } }))
        .mockResolvedValueOnce({ data: { reply: { DATA: [{ id: 1 }] } } });
      await expect(runAction(ctx, 'getCaseDetails', { caseId: 9 })).resolves.toMatchObject({
        found: true,
        artifacts: null,
        issues: [{ id: 1 }],
        errors: [{ part: 'artifacts', message: expect.stringContaining('HTTP 403): no view') }],
      });
    });
  });

  it('getIssues maps the filters, the evidence flag and the sort', async () => {
    const { ctx, request } = createContext();
    request.mockResolvedValueOnce({
      data: { reply: { TOTAL_COUNT: 2, FILTER_COUNT: 2, DATA: [] } },
    });
    await runAction(ctx, 'getIssues', {
      ids: [1, 2],
      severity: ['HIGH'],
      detectionMethod: ['XDR Agent'],
      status: ['New'],
      insertedAfter: 5,
      includeEvidences: true,
      sortField: 'severity',
      sortOrder: 'desc',
    });
    expect(sent(request)).toEqual([
      {
        url: `${BASE}/issue/search`,
        body: {
          filters: [
            { field: 'id', operator: 'in', value: [1, 2] },
            { field: 'severity', operator: 'in', value: ['HIGH'] },
            { field: 'detection.method', operator: 'in', value: ['XDR Agent'] },
            { field: 'status.progress', operator: 'in', value: ['New'] },
            { field: '_insert_time', operator: 'gte', value: 5 },
          ],
          include_evidences: true,
          sort: { field: 'severity', keyword: 'desc' },
          search_from: 0,
          search_to: 100,
        },
      },
    ]);
  });
});
