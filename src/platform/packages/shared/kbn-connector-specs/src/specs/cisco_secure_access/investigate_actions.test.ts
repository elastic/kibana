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
  it('getDomainIntel reads the categorization in one call', async () => {
    const entry = { status: -1, security_categories: ['Malware'], content_categories: [] };
    mockClient.get.mockResolvedValueOnce({ data: { 'bad.example.com': entry } });
    const result = await run('getDomainIntel', { domain: 'bad.example.com' });
    expect(mockClient.get.mock.calls).toEqual([
      [`${INVESTIGATE}/domains/categorization/bad.example.com`, { params: { showLabels: true } }],
    ]);
    expect(result).toEqual({ domain: 'bad.example.com', categorization: entry });
  });

  it('getDomainRisk reads the risk score in one call', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { risk_score: 90, indicators: [] } });
    const result = await run('getDomainRisk', { domain: 'bad.example.com' });
    expect(mockClient.get.mock.calls).toEqual([
      [`${INVESTIGATE}/domains/risk-score/bad.example.com`],
    ]);
    expect(result).toEqual({ risk_score: 90, indicators: [] });
  });

  it('getDomainRisk throws the vendor error', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(403));
    await expect(run('getDomainRisk', { domain: 'a.example.com' })).rejects.toThrow(
      'status code 403'
    );
  });

  it('getIpIntel reads passive DNS in one call, 50 records by default', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { records: [{ name: 'a.example.com' }] } });
    const result = await run('getIpIntel', { ip: '2001:db8::1' });
    expect(mockClient.get.mock.calls).toEqual([
      [`${INVESTIGATE}/pdns/ip/2001%3Adb8%3A%3A1`, { params: { limit: 50, offset: 0 } }],
    ]);
    expect(result).toEqual({ records: [{ name: 'a.example.com' }] });
  });

  it('getIpIntel throws when the passive DNS read fails', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(404));
    await expect(run('getIpIntel', { ip: '1.1.1.1' })).rejects.toThrow('status code 404');
  });

  it('getIpAsn reads the AS data of an IPv4 address in one call', async () => {
    mockClient.get.mockResolvedValueOnce({ data: [{ asn: 13335 }] });
    const result = await run('getIpAsn', { ip: '1.1.1.1' });
    expect(mockClient.get.mock.calls).toEqual([
      [`${INVESTIGATE}/bgp_routes/ip/1.1.1.1/as_for_ip.json`],
    ]);
    expect(result).toEqual([{ asn: 13335 }]);
  });

  it('getIpAsn throws the vendor error and refuses IPv6', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(500));
    await expect(run('getIpAsn', { ip: '1.1.1.1' })).rejects.toThrow('status code 500');
    expect(parse('getIpAsn', { ip: '2001:db8::1' }).success).toBe(false);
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
