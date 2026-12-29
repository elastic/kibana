/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  REST,
  inputError,
  mockCtx,
  runAction,
  scHttpError,
  scResponse,
  sentRequests,
} from './test_helpers';

describe('listScans', () => {
  it('keeps scans whose name contains the text, case aside, in each list', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(
        scResponse({
          usable: [
            { id: '1', name: 'Lab Scan1' },
            { id: '2', name: 'Weekly' },
          ],
          manageable: [{ id: '1', name: 'Lab Scan1' }],
        })
      ),
    });
    await expect(runAction('listScans', ctx, { name: 'lab' })).resolves.toEqual({
      usable: [{ id: '1', name: 'Lab Scan1' }],
      manageable: [{ id: '1', name: 'Lab Scan1' }],
    });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'GET',
      url: `${REST}/scan`,
      params: {
        fields: 'id,uuid,name,description,status,ipList,type,repository,zone,schedule,policy',
      },
    });
  });

  it('asks for one list only when scope is given', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(scResponse({ manageable: [] })) });
    await expect(runAction('listScans', ctx, { scope: 'manageable' })).resolves.toEqual({
      manageable: [],
    });
    expect((sentRequests(ctx)[0].params as Record<string, string>).filter).toBe('manageable');
  });
});

describe('launchScan', () => {
  it('launches by id or UUID with no body and returns the new scan result', async () => {
    const launched = { scanID: '2', scanResult: { id: '91', status: 'Queued', jobID: '5' } };
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(scResponse(launched)) });
    await expect(runAction('launchScan', ctx, { scanId: '2' })).resolves.toEqual(launched);
    await runAction('launchScan', ctx, { scanId: '3f2b6c1e-9a4d-4c3b-8f1a-2b7c9d0e1f23' });

    const [byId, byUuid] = sentRequests(ctx);
    expect(byId).toMatchObject({ method: 'POST', url: `${REST}/scan/2/launch` });
    expect(byId).not.toHaveProperty('data');
    expect(byUuid.url).toBe(`${REST}/scan/3f2b6c1e-9a4d-4c3b-8f1a-2b7c9d0e1f23/launch`);
  });

  it('accepts an upper-case UUID whose version and variant bits are not RFC 4122', () => {
    expect(
      inputError('launchScan', { scanId: '0DE7DBD6-54B2-0D6B-0BAF-CE96373DDF04' })
    ).toBeUndefined();
  });

  it('refuses an id that is neither digits nor a UUID before any request', () => {
    expect(inputError('launchScan', { scanId: '../2' })).toBeDefined();
    expect(inputError('launchScan', { scanId: '' })).toBeDefined();
    expect(inputError('launchScan', { scanId: '12345678901' })).toBeDefined();
  });

  it('fails with the reason Security Center gives when the scan cannot start', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockRejectedValue(scHttpError(403, 10, 'Resource is not supported.\n')),
    });
    await expect(runAction('launchScan', ctx, { scanId: '999' })).rejects.toThrow(
      'launchScan failed (HTTP 403): Resource is not supported.'
    );
  });
});

describe('getScanResult', () => {
  it('reads one run with its status and progress fields', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(scResponse({ id: '91', status: 'Running' })),
    });
    await expect(runAction('getScanResult', ctx, { scanResultId: '91' })).resolves.toEqual({
      id: '91',
      status: 'Running',
    });
    const [request] = sentRequests(ctx);
    expect(request.url).toBe(`${REST}/scanResult/91`);
    expect((request.params as { fields: string }).fields).toContain('status,running,importStatus');
  });
});

describe('listScanResults', () => {
  it('sends the window and state, then keeps the runs of one scan up to limit per list', async () => {
    const run = (id: string, scanId: string) => ({ id, scan: { id: scanId } });
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(
        scResponse({
          usable: [run('1', '2'), run('2', '7'), run('3', '2'), run('4', '2')],
          manageable: [run('1', '2')],
        })
      ),
    });
    const result = await runAction('listScanResults', ctx, {
      startTime: 1700000000,
      endTime: 1700086400,
      state: 'completed',
      scanId: '2',
      limit: 2,
    });

    expect(result).toEqual({
      truncated: true,
      usable: [run('1', '2'), run('3', '2')],
      manageable: [run('1', '2')],
    });
    expect(Object.keys(result)[0]).toBe('truncated');
    expect(sentRequests(ctx)[0]).toMatchObject({
      url: `${REST}/scanResult`,
      params: { startTime: 1700000000, endTime: 1700086400, filter: 'completed' },
    });
  });

  it('reports truncated only when a list has more matching runs than limit', async () => {
    const runs = [
      { id: '1', scan: { id: '2' } },
      { id: '2', scan: { id: '7' } },
      { id: '3', scan: { id: '2' } },
    ];
    const list = (lists: Record<string, unknown>, input: Record<string, unknown>) =>
      runAction(
        'listScanResults',
        mockCtx({ request: jest.fn().mockResolvedValue(scResponse(lists)) }),
        input
      );

    // Exactly limit rows, and rows of another scan, are not a cut.
    await expect(list({ usable: runs }, { limit: 3 })).resolves.toEqual({
      truncated: false,
      usable: runs,
    });
    await expect(list({ usable: runs }, { scanId: '2', limit: 2 })).resolves.toMatchObject({
      truncated: false,
    });
    await expect(list({ usable: [], manageable: runs }, { limit: 2 })).resolves.toEqual({
      truncated: true,
      usable: [],
      manageable: runs.slice(0, 2),
    });
  });

  it('refuses a window that ends before it starts', () => {
    expect(inputError('listScanResults', { startTime: 200, endTime: 100 })).toBe(
      'endTime must not be before startTime.'
    );
    expect(inputError('listScanResults', { startTime: 100, endTime: 100 })).toBeUndefined();
  });
});

describe('listScanners and listScanZones', () => {
  it('asks only for scanner fields that carry no credentials', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(scResponse([{ id: '1', name: 'Scanner' }])),
    });
    await expect(runAction('listScanners', ctx)).resolves.toEqual({
      scanners: [{ id: '1', name: 'Scanner' }],
    });
    expect(sentRequests(ctx)[0]).toMatchObject({
      url: `${REST}/scanner`,
      params: { fields: 'id,name,description,status,agentCapable' },
    });
  });

  it('lists scan zones with their scanners', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(scResponse([])) });
    await expect(runAction('listScanZones', ctx)).resolves.toEqual({ zones: [] });
    expect(sentRequests(ctx)[0]).toMatchObject({
      url: `${REST}/zone`,
      params: { fields: 'id,uuid,name,description,ipList,activeScanners,totalScanners,scanners' },
    });
  });
});
