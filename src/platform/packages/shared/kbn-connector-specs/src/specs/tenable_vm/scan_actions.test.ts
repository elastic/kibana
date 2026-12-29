/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, httpError, mockClient, parses, run, sent } from './test_helpers';

const SCHEDULE_UUID = 'template-5b5b5a4b-0b2c-4c47-9d1d-6a0f0e1a2b3c';

describe('listScans', () => {
  it('sends the optional filters as query parameters', async () => {
    mockClient.request.mockResolvedValue({ data: { scans: [], folders: [] } });
    await run('listScans', { folderId: 3, lastModificationDate: 1764547200 });
    expect(sent()).toEqual({
      method: 'GET',
      url: `${API}/scans`,
      params: {
        folder_id: 3,
        last_modification_date: 1764547200,
        started_from: undefined,
        started_to: undefined,
      },
    });
  });

  it('rejects a negative time', () => {
    expect(parses('listScans', { startedFrom: -1 })).toBe(false);
  });
});

describe('getScan', () => {
  it('reads the latest status of a scan by numeric id or schedule UUID', async () => {
    mockClient.request.mockResolvedValue({ data: { status: 'running' } });
    expect(await run('getScan', { scanId: '45' })).toEqual({ status: 'running' });
    await run('getScan', { scanId: SCHEDULE_UUID });
    expect(sent(0)).toEqual({ method: 'GET', url: `${API}/scans/45/latest-status` });
    expect(sent(1).url).toBe(`${API}/scans/${SCHEDULE_UUID}/latest-status`);
  });

  it('accepts the numeric id exactly as listScans returns it', async () => {
    mockClient.request.mockResolvedValue({ data: { status: 'running' } });
    await run('getScan', { scanId: 45 });
    expect(sent().url).toBe(`${API}/scans/45/latest-status`);
  });

  it('rejects a scan id that could change the path', () => {
    for (const scanId of ['..', '45/stop', '%2e%2e', '45?x=1', '', '  ']) {
      expect(parses('getScan', { scanId })).toBe(false);
    }
    for (const scanId of [-1, 1.5, 2 ** 31]) {
      expect(parses('getScan', { scanId })).toBe(false);
    }
  });
});

describe('launchScan', () => {
  it('sends an empty JSON body when no option is given and returns scan_uuid', async () => {
    mockClient.request.mockResolvedValue({ data: { scan_uuid: 'b5f9e3a1-run' } });
    const result = await run('launchScan', { scanId: '45' });
    expect(sent()).toEqual({ method: 'POST', url: `${API}/scans/45/launch`, data: {} });
    expect(result).toEqual({ scan_uuid: 'b5f9e3a1-run' });
  });

  it('sends alt_targets and rollover when given', async () => {
    mockClient.request.mockResolvedValue({ data: {} });
    await run('launchScan', { scanId: '45', altTargets: ['10.60.0.203'], rollover: false });
    expect(sent().data).toEqual({ alt_targets: ['10.60.0.203'], rollover: false });
  });

  it('throws HTTP 403 for a disabled scan', async () => {
    mockClient.request.mockRejectedValue(httpError(403, { error: 'Scan is disabled' }));
    await expect(run('launchScan', { scanId: '45' })).rejects.toThrow(
      'launchScan failed (HTTP 403): Scan is disabled'
    );
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });

  it('throws HTTP 404 for an unknown scan id', async () => {
    mockClient.request.mockRejectedValue(
      httpError(404, { error: 'The requested file was not found' })
    );
    await expect(run('launchScan', { scanId: '999999' })).rejects.toThrow(
      'launchScan failed (HTTP 404): The requested file was not found'
    );
  });
});

describe('getScanResults', () => {
  it('reads the latest run, or the run named by historyId', async () => {
    mockClient.request.mockResolvedValue({ data: { info: { status: 'completed' } } });
    await run('getScanResults', { scanId: '45' });
    await run('getScanResults', { scanId: '45', historyId: 1234 });
    expect(sent(0)).toEqual({
      method: 'GET',
      url: `${API}/scans/45`,
      params: { history_id: undefined },
    });
    expect(sent(1).params).toEqual({ history_id: 1234 });
  });

  it('returns the archived result of a run older than 35 days as it is', async () => {
    const archived = { info: { status: 'completed', is_archived: true } };
    mockClient.request.mockResolvedValue({ data: archived });
    expect(await run('getScanResults', { scanId: '45', historyId: 1234 })).toEqual(archived);
  });
});

describe('getScanResults output', () => {
  it('leaves out the static filter catalog and keeps hosts, vulnerabilities and info', async () => {
    const data = {
      info: { status: 'completed' },
      hosts: [{ host_id: 1 }],
      vulnerabilities: [],
      filters: [{ name: 'x' }],
    };
    mockClient.request.mockResolvedValue({ data });
    expect(await run('getScanResults', { scanId: '45' })).toEqual({
      info: data.info,
      hosts: data.hosts,
      vulnerabilities: data.vulnerabilities,
    });
  });
});

describe('getScanHistory', () => {
  it('always sends exclude_rollover, false by default', async () => {
    mockClient.request.mockResolvedValue({ data: { history: [], pagination: { total: 0 } } });
    await run('getScanHistory', { scanId: '45' });
    await run('getScanHistory', {
      scanId: '45',
      limit: 2,
      offset: 2,
      sort: 'start_date:desc',
      excludeRollover: true,
    });
    expect(sent(0)).toEqual({
      method: 'GET',
      url: `${API}/scans/45/history`,
      params: { limit: 50, offset: undefined, sort: undefined, exclude_rollover: false },
    });
    expect(sent(1).params).toEqual({
      limit: 2,
      offset: 2,
      sort: 'start_date:desc',
      exclude_rollover: true,
    });
  });

  it('rejects a sort that is not field:asc or field:desc and a zero limit', () => {
    expect(parses('getScanHistory', { scanId: '45', sort: 'start_date' })).toBe(false);
    expect(parses('getScanHistory', { scanId: '45', limit: 0 })).toBe(false);
    expect(parses('getScanHistory', { scanId: '45', limit: 201 })).toBe(false);
    expect(parses('getScanHistory', { scanId: '45', limit: 200 })).toBe(true);
  });
});

describe('stopScan', () => {
  it('posts the stop request without a body and returns the scan id', async () => {
    mockClient.request.mockResolvedValue({ data: '' });
    const result = await run('stopScan', { scanId: '45' });
    expect(sent()).toEqual({ method: 'POST', url: `${API}/scans/45/stop` });
    expect(result).toEqual({ scanId: '45', stopRequested: true });
  });

  it('throws HTTP 409 when the scan is not running', async () => {
    mockClient.request.mockRejectedValue(httpError(409, { error: 'Invalid scan status' }));
    await expect(run('stopScan', { scanId: '45' })).rejects.toThrow(
      'stopScan failed (HTTP 409): Invalid scan status'
    );
  });

  it('throws HTTP 404 for an unknown scan id', async () => {
    mockClient.request.mockRejectedValue(
      httpError(404, { error: 'Scan with schedule id 999999 not found.' })
    );
    await expect(run('stopScan', { scanId: '999999' })).rejects.toThrow(
      'stopScan failed (HTTP 404): Scan with schedule id 999999 not found.'
    );
  });
});

describe('listScanners', () => {
  it('lists the scanners and rejects any input', async () => {
    mockClient.request.mockResolvedValue({
      data: { scanners: [{ id: 1, name: 'Cloud', key: 'linking-key', license: { type: 'x' } }] },
    });
    expect(await run('listScanners', {})).toEqual({ scanners: [{ id: 1, name: 'Cloud' }] });
    expect(sent()).toEqual({ method: 'GET', url: `${API}/scanners` });
    expect(parses('listScanners', { type: 'managed' })).toBe(false);
  });

  it('returns an empty list when the body has no scanners', async () => {
    mockClient.request.mockResolvedValue({ data: undefined });
    expect(await run('listScanners', {})).toEqual({ scanners: [] });
  });
});
