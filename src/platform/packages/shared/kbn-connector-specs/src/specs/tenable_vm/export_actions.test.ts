/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, EXPORT_UUID, httpError, mockClient, parses, run, sent } from './test_helpers';

describe('requestVulnerabilityExport', () => {
  it('sends only the filters given and groups tags by category', async () => {
    mockClient.request.mockResolvedValue({ data: { export_uuid: EXPORT_UUID } });
    const result = await run('requestVulnerabilityExport', {
      numAssets: 500,
      cveIds: ['CVE-2024-3400'],
      state: ['OPEN', 'FIXED'],
      tags: [
        { category: 'Location', value: 'London' },
        { category: 'Location', value: 'Paris' },
        { category: 'soar_test', value: 'connector-run' },
      ],
      since: 1764547200,
      includePluginOutput: false,
    });
    expect(sent()).toEqual({
      method: 'POST',
      url: `${API}/vulns/export`,
      data: {
        num_assets: 500,
        include_plugin_output: false,
        properties: undefined,
        filters: {
          cve_id: ['CVE-2024-3400'],
          state: ['OPEN', 'FIXED'],
          since: 1764547200,
          'tag.Location': ['London', 'Paris'],
          'tag.soar_test': ['connector-run'],
        },
      },
    });
    expect(result).toEqual({ export_uuid: EXPORT_UUID });
  });

  it('sends no filters object when no filter is given', async () => {
    mockClient.request.mockResolvedValue({ data: { export_uuid: EXPORT_UUID } });
    await run('requestVulnerabilityExport', {});
    expect(sent().data).not.toHaveProperty('filters');
  });

  it('rejects numAssets outside 50 to 5000, a lowercase state and over 200 CVE ids', () => {
    expect(parses('requestVulnerabilityExport', { numAssets: 49 })).toBe(false);
    expect(parses('requestVulnerabilityExport', { numAssets: 5001 })).toBe(false);
    expect(parses('requestVulnerabilityExport', { state: ['open'] })).toBe(false);
    expect(parses('requestVulnerabilityExport', { cveIds: Array(201).fill('CVE-1') })).toBe(false);
  });

  it('throws HTTP 429 when ten exports already run', async () => {
    mockClient.request.mockRejectedValue(httpError(429, { error: 'Too many exports' }));
    await expect(run('requestVulnerabilityExport', {})).rejects.toThrow(
      'requestVulnerabilityExport failed (HTTP 429): Too many exports'
    );
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });
});

describe('getVulnerabilityExportStatus', () => {
  it('reads the status of an export', async () => {
    mockClient.request.mockResolvedValue({ data: { status: 'FINISHED', chunks_available: [1] } });
    await run('getVulnerabilityExportStatus', { exportUuid: EXPORT_UUID });
    expect(sent()).toEqual({ method: 'GET', url: `${API}/vulns/export/${EXPORT_UUID}/status` });
  });
});

describe('downloadVulnerabilityExportChunk', () => {
  it('parses the octet-stream body as a JSON array and returns the records', async () => {
    mockClient.request.mockResolvedValue({ data: '[{"plugin":{"id":1}},{"plugin":{"id":2}}]' });
    expect(
      await run('downloadVulnerabilityExportChunk', { exportUuid: EXPORT_UUID, chunkId: 1 })
    ).toEqual({
      exportUuid: EXPORT_UUID,
      chunkId: 1,
      count: 2,
      records: [{ plugin: { id: 1 } }, { plugin: { id: 2 } }],
    });
    expect(sent()).toEqual({
      method: 'GET',
      url: `${API}/vulns/export/${EXPORT_UUID}/chunks/1`,
      maxContentLength: 10 * 1024 * 1024,
    });
  });

  it('keeps an already parsed array', async () => {
    mockClient.request.mockResolvedValue({ data: [] });
    const result = await run('downloadVulnerabilityExportChunk', {
      exportUuid: EXPORT_UUID,
      chunkId: 0,
    });
    expect(result).toEqual({ exportUuid: EXPORT_UUID, chunkId: 0, count: 0, records: [] });
  });

  it('throws when the chunk is not a JSON array', async () => {
    mockClient.request.mockResolvedValue({ data: '{"error":"x"}' });
    await expect(
      run('downloadVulnerabilityExportChunk', { exportUuid: EXPORT_UUID, chunkId: 1 })
    ).rejects.toThrow('downloadVulnerabilityExportChunk failed: the chunk is not a JSON array');
  });
});

describe('exportScan', () => {
  it('joins the chapters with semicolons and returns only the file id', async () => {
    mockClient.request.mockResolvedValue({ data: { file: 123456, temp_token: 'secret-token' } });
    const result = await run('exportScan', {
      scanId: '45',
      format: 'pdf',
      chapters: ['vuln_hosts_summary', 'vuln_by_host'],
      historyId: 7,
    });
    expect(sent()).toEqual({
      method: 'POST',
      url: `${API}/scans/45/export`,
      params: { history_id: 7 },
      data: { format: 'pdf', chapters: 'vuln_hosts_summary;vuln_by_host' },
    });
    expect(result).toEqual({ scanId: '45', file: '123456' });
  });

  it('needs chapters for html and pdf and refuses them for csv and nessus', () => {
    expect(parses('exportScan', { scanId: '45', format: 'html' })).toBe(false);
    expect(parses('exportScan', { scanId: '45', format: 'csv', chapters: ['vuln_by_host'] })).toBe(
      false
    );
    expect(parses('exportScan', { scanId: '45', format: 'nessus' })).toBe(true);
    expect(parses('exportScan', { scanId: '45', format: 'db' })).toBe(false);
  });
});

describe('getScanExportStatus', () => {
  it('reads the status of a scan report and validates the file id', async () => {
    mockClient.request.mockResolvedValue({ data: { status: 'ready' } });
    expect(await run('getScanExportStatus', { scanId: '45', fileId: '123456' })).toEqual({
      status: 'ready',
    });
    expect(sent()).toEqual({ method: 'GET', url: `${API}/scans/45/export/123456/status` });
    expect(parses('getScanExportStatus', { scanId: '45', fileId: '../1' })).toBe(false);
    expect(
      parses('getScanExportStatus', { scanId: '45', fileId: 'SSEUF-77c58743-C:edb54c4-pdf' })
    ).toBe(true);
  });
});

describe('requestVulnerabilityExport state limit', () => {
  const withStates = (state: string[]) => parses('requestVulnerabilityExport', { state });

  it('accepts the three vulnerability states and rejects a fourth entry', () => {
    expect(withStates(['OPEN', 'REOPENED', 'FIXED'])).toBe(true);
    expect(withStates(['OPEN', 'REOPENED', 'FIXED', 'OPEN'])).toBe(false);
  });
});

describe('downloadScanExport', () => {
  const download = (format: string, maxBytes?: number) =>
    run('downloadScanExport', { scanId: '45', fileId: '123456', format, maxBytes });

  it('returns a text report inline and requests the bytes', async () => {
    mockClient.request.mockResolvedValue({ data: Buffer.from('Plugin,Host\n19506,web01\n') });
    expect(await download('csv')).toEqual({
      scanId: '45',
      fileId: '123456',
      format: 'csv',
      sizeBytes: 24,
      truncated: false,
      encoding: 'utf8',
      content: 'Plugin,Host\n19506,web01\n',
    });
    expect(sent()).toEqual({
      method: 'GET',
      url: `${API}/scans/45/export/123456/download`,
      responseType: 'arraybuffer',
      maxContentLength: 10 * 1024 * 1024,
    });
  });

  it('cuts text at maxBytes before a character that does not fit', async () => {
    mockClient.request.mockResolvedValue({ data: Buffer.from('abécd') });
    const result = await download('html', 3);
    expect(result).toMatchObject({ sizeBytes: 6, truncated: true, content: 'ab' });
  });

  it('returns a pdf as base64, or no content when it is larger than maxBytes', async () => {
    mockClient.request.mockResolvedValue({ data: Buffer.from('%PDF-1.7') });
    expect(await download('pdf')).toMatchObject({
      encoding: 'base64',
      truncated: false,
      content: Buffer.from('%PDF-1.7').toString('base64'),
    });
    expect(await download('pdf', 4)).toMatchObject({
      encoding: 'base64',
      sizeBytes: 8,
      truncated: true,
      content: null,
    });
  });

  it('cuts the text at 1 MiB when maxBytes is not given, and accepts exactly 10 MiB', async () => {
    mockClient.request.mockResolvedValue({ data: Buffer.alloc(1024 * 1024 + 1, 'a') });
    const result = (await download('csv')) as { truncated: boolean; content: string };
    expect(result.truncated).toBe(true);
    expect(result.content).toHaveLength(1024 * 1024);
    expect(
      parses('downloadScanExport', {
        scanId: '45',
        fileId: '1',
        format: 'csv',
        maxBytes: 10 * 1024 * 1024,
      })
    ).toBe(true);
  });

  it('rejects maxBytes above 10 MiB', () => {
    expect(
      parses('downloadScanExport', {
        scanId: '45',
        fileId: '1',
        format: 'csv',
        maxBytes: 10 * 1024 * 1024 + 1,
      })
    ).toBe(false);
  });

  it('throws HTTP 404 when the file is no longer available', async () => {
    mockClient.request.mockRejectedValue(httpError(404, Buffer.from('')));
    await expect(download('csv')).rejects.toThrow('downloadScanExport failed (HTTP 404)');
  });
});
