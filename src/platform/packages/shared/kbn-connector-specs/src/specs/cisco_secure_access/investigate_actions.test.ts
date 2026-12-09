/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, httpError, mockClient, parse, run } from './test_helpers';

const INVESTIGATE = `${API}/investigate/v2`;

describe('investigate actions', () => {
  it('getDomainIntel reads the categorization and the risk score', async () => {
    const entry = { status: -1, security_categories: ['Malware'], content_categories: [] };
    mockClient.get
      .mockResolvedValueOnce({ data: { 'bad.example.com': entry } })
      .mockResolvedValueOnce({ data: { risk_score: 90, indicators: [] } });
    const result = await run('getDomainIntel', { domain: 'bad.example.com' });
    expect(mockClient.get.mock.calls).toEqual([
      [`${INVESTIGATE}/domains/categorization/bad.example.com`, { params: { showLabels: true } }],
      [`${INVESTIGATE}/domains/risk-score/bad.example.com`],
    ]);
    expect(result).toEqual({
      domain: 'bad.example.com',
      categorization: entry,
      risk: { risk_score: 90, indicators: [] },
    });
  });

  it('getDomainIntel throws when the risk score read fails', async () => {
    mockClient.get.mockResolvedValueOnce({ data: {} }).mockRejectedValueOnce(httpError(403));
    await expect(run('getDomainIntel', { domain: 'a.example.com' })).rejects.toThrow(
      'status code 403'
    );
  });

  it('getIpIntel returns passive DNS and the AS data of an IPv4 address', async () => {
    mockClient.get
      .mockResolvedValueOnce({ data: { records: [{ name: 'a.example.com' }] } })
      .mockResolvedValueOnce({ data: [{ asn: 13335 }] });
    const result = await run('getIpIntel', { ip: '1.1.1.1', limit: 10 });
    expect(mockClient.get.mock.calls).toEqual([
      [`${INVESTIGATE}/pdns/ip/1.1.1.1`, { params: { limit: 10, offset: 0 } }],
      [`${INVESTIGATE}/bgp_routes/ip/1.1.1.1/as_for_ip.json`],
    ]);
    expect(result).toEqual({
      ip: '1.1.1.1',
      pdns: { records: [{ name: 'a.example.com' }] },
      asn: [{ asn: 13335 }],
      asnError: null,
    });
  });

  it('getIpIntel keeps the passive DNS result when the AS lookup fails', async () => {
    mockClient.get
      .mockResolvedValueOnce({ data: { records: [] } })
      .mockRejectedValueOnce(httpError(500));
    const result = await run('getIpIntel', { ip: '1.1.1.1' });
    // Without a limit, 50 records are asked for: an agent-safe page.
    expect(mockClient.get.mock.calls[0]).toEqual([
      `${INVESTIGATE}/pdns/ip/1.1.1.1`,
      { params: { limit: 50, offset: 0 } },
    ]);
    expect(result).toEqual({
      ip: '1.1.1.1',
      pdns: { records: [] },
      asn: null,
      asnError: 'Request failed with status code 500',
    });
  });

  it('getIpIntel skips the AS lookup for IPv6', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { records: [] } });
    const result = await run('getIpIntel', { ip: '2001:db8::1' });
    expect(mockClient.get).toHaveBeenCalledTimes(1);
    expect(mockClient.get.mock.calls[0][0]).toBe(`${INVESTIGATE}/pdns/ip/2001%3Adb8%3A%3A1`);
    expect(result).toMatchObject({ asn: null, asnError: null });
  });

  it('getIpIntel throws when the passive DNS read fails', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(404));
    await expect(run('getIpIntel', { ip: '1.1.1.1' })).rejects.toThrow('status code 404');
  });

  it('getIpIntel refuses a value that is not an IP address', () => {
    expect(parse('getIpIntel', { ip: 'example.com' }).error?.issues[0].path).toEqual(['ip']);
  });

  it('getUrlIntel rates the host name of the URL', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { 'www.cisco.com': { status: 1 } } });
    const result = await run('getUrlIntel', { url: 'https://www.cisco.com/path?q=1' });
    expect(mockClient.get.mock.calls[0][0]).toBe(
      `${INVESTIGATE}/domains/categorization/www.cisco.com`
    );
    expect(result).toEqual({
      url: 'https://www.cisco.com/path?q=1',
      host: 'www.cisco.com',
      categorization: { status: 1 },
    });
  });

  it('getUrlIntel refuses a URL that is not http or https', () => {
    expect(parse('getUrlIntel', { url: 'ftp://example.com/a' }).error?.issues[0].path).toEqual([
      'url',
    ]);
  });

  it('getDomainIntel refuses dot segments', () => {
    expect(parse('getDomainIntel', { domain: '..' }).error?.issues[0].path).toEqual(['domain']);
  });
});
