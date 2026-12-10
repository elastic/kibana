/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, ASSET_ID, httpError, mockClient, parses, run, sent } from './test_helpers';

const hostFilter = { filter: 'host.hostname', quality: 'match', value: 'web01' };
const ipFilter = { filter: 'ipv4', quality: 'eq', value: '10.60.0.203' };

describe('searchAssets', () => {
  it('sends the filters as indexed query keys and returns the response', async () => {
    mockClient.request.mockResolvedValue({ data: { assets: [{ id: ASSET_ID }], total: 1 } });
    const result = await run('searchAssets', {
      filters: [hostFilter, ipFilter],
      filterSearchType: 'or',
      dateRange: 30,
    });
    expect(sent()).toEqual({
      method: 'GET',
      url: `${API}/workbenches/assets`,
      params: {
        'filter.0.filter': 'host.hostname',
        'filter.0.quality': 'match',
        'filter.0.value': 'web01',
        'filter.1.filter': 'ipv4',
        'filter.1.quality': 'eq',
        'filter.1.value': '10.60.0.203',
        'filter.search_type': 'or',
        date_range: 30,
      },
    });
    expect(result).toEqual({ assets: [{ id: ASSET_ID }], total: 1 });
  });

  it('sends all_fields=full only when allFields is true', async () => {
    mockClient.request.mockResolvedValue({ data: {} });
    await run('searchAssets', { filters: [hostFilter], allFields: true });
    await run('searchAssets', { filters: [hostFilter], allFields: false });
    expect(sent(0).params).toMatchObject({ all_fields: 'full' });
    expect(sent(1).params).not.toHaveProperty('all_fields');
  });

  it('requires at least one filter', () => {
    expect(parses('searchAssets', {})).toBe(false);
    expect(parses('searchAssets', { dateRange: 7 })).toBe(false);
  });

  it('rejects an empty or blank filter and more than 20 filters', () => {
    expect(parses('searchAssets', { filters: [] })).toBe(false);
    expect(parses('searchAssets', { filters: [{ ...hostFilter, value: '  ' }] })).toBe(false);
    expect(parses('searchAssets', { filters: Array(21).fill(hostFilter) })).toBe(false);
    expect(parses('searchAssets', { filters: Array(20).fill(hostFilter) })).toBe(true);
  });

  it('rejects a dateRange above 90 days and an unknown input', () => {
    expect(parses('searchAssets', { filters: [hostFilter], dateRange: 91 })).toBe(false);
    expect(parses('searchAssets', { filters: [hostFilter], dateRange: 90 })).toBe(true);
    expect(parses('searchAssets', { filters: [hostFilter], hostname: 'web01' })).toBe(false);
  });

  it('throws the error with the action name, the status and the Tenable message', async () => {
    const error = httpError(400, { error: 'Invalid filter host.name' });
    mockClient.request.mockRejectedValue(error);
    await expect(run('searchAssets', { filters: [hostFilter] })).rejects.toThrow(
      'searchAssets failed (HTTP 400): Invalid filter host.name'
    );
    expect(error.response.status).toBe(400);
  });

  it('makes one request on HTTP 429 and keeps the retry-after header on the error', async () => {
    mockClient.request.mockRejectedValue(httpError(429, {}, { 'retry-after': '30' }));
    const thrown = await run('searchAssets', { filters: [hostFilter] }).catch((e) => e);
    expect(thrown.message).toBe('searchAssets failed (HTTP 429)');
    expect(thrown.response.headers['retry-after']).toBe('30');
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });
});

describe('searchVulnerabilities', () => {
  it('reads the vulnerabilities of one asset when assetId is given', async () => {
    mockClient.request.mockResolvedValue({ data: { vulnerabilities: [] } });
    await run('searchVulnerabilities', { assetId: ASSET_ID, dateRange: 7 });
    expect(sent()).toEqual({
      method: 'GET',
      url: `${API}/workbenches/assets/${ASSET_ID}/vulnerabilities`,
      params: { date_range: 7 },
    });
  });

  it('lists the affected assets across the account without assetId', async () => {
    mockClient.request.mockResolvedValue({ data: { assets: [] } });
    await run('searchVulnerabilities', {
      filters: [{ filter: 'plugin.attributes.cve.raw', quality: 'eq', value: 'CVE-2024-3400' }],
    });
    expect(sent().url).toBe(`${API}/workbenches/assets/vulnerabilities`);
    expect(sent().params).toEqual({
      'filter.0.filter': 'plugin.attributes.cve.raw',
      'filter.0.quality': 'eq',
      'filter.0.value': 'CVE-2024-3400',
    });
  });

  it('requires assetId or at least one filter', () => {
    expect(parses('searchVulnerabilities', {})).toBe(false);
    expect(parses('searchVulnerabilities', { dateRange: 7 })).toBe(false);
    expect(parses('searchVulnerabilities', { filters: [hostFilter] })).toBe(true);
  });

  it('rejects an assetId that is not a UUID', () => {
    expect(parses('searchVulnerabilities', { assetId: '../scans' })).toBe(false);
    expect(parses('searchVulnerabilities', { assetId: ASSET_ID })).toBe(true);
  });
});

describe('getPlugin', () => {
  it('reads one plugin by id', async () => {
    mockClient.request.mockResolvedValue({ data: { id: 19506, name: 'Nessus Scan Information' } });
    const result = await run('getPlugin', { pluginId: 19506 });
    expect(sent()).toEqual({ method: 'GET', url: `${API}/plugins/plugin/19506` });
    expect(result).toEqual({ id: 19506, name: 'Nessus Scan Information' });
  });

  it('rejects a missing, zero or non-integer plugin id', () => {
    expect(parses('getPlugin', {})).toBe(false);
    expect(parses('getPlugin', { pluginId: 0 })).toBe(false);
    expect(parses('getPlugin', { pluginId: 1.5 })).toBe(false);
  });

  it('throws HTTP 404 for an unknown plugin', async () => {
    mockClient.request.mockRejectedValue(httpError(404, { error: 'Plugin not found' }));
    await expect(run('getPlugin', { pluginId: 1 })).rejects.toThrow(
      'getPlugin failed (HTTP 404): Plugin not found'
    );
  });
});
