/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DomainToolsConnector } from './domaintools';
import { API, httpError, mockClient, ok, parse, run, sentGetUrl } from './test_helpers';

describe('irisInvestigate', () => {
  const page = {
    response: {
      results_count: 1,
      has_more_results: true,
      position: 'pos-2',
      results: [{ domain: 'example.com', domain_risk: { risk_score: 87 } }],
    },
  };

  it('profiles one domain and always sends the page size', async () => {
    mockClient.get.mockResolvedValue(ok(page));

    const result = await run('irisInvestigate', { domain: 'example.com' });

    expect(sentGetUrl()).toBe(`${API}/v1/iris-investigate/?domain=example.com&page_size=10`);
    expect(result).toEqual(page);
  });

  it('reads the next page with the position and the parsed WHOIS flag', async () => {
    mockClient.get.mockResolvedValue(ok(page));

    await run('irisInvestigate', {
      email: 'admin@example.com',
      pageSize: 100,
      position: 'pos-2',
      parsedWhois: true,
    });

    expect(sentGetUrl()).toBe(
      `${API}/v1/iris-investigate/?email=admin%40example.com&page_size=100&position=pos-2&parsed_whois=true`
    );
  });

  it('returns a 206 partial answer as data', async () => {
    mockClient.get.mockResolvedValue(ok(page, 206));

    await expect(run('irisInvestigate', { ip: '192.0.2.10' })).resolves.toEqual(page);
  });

  it('throws the vendor error with its status on a rate limit', async () => {
    mockClient.get.mockRejectedValue(httpError(503, { error: { message: 'Rate limit' } }));

    await expect(run('irisInvestigate', { domain: 'example.com' })).rejects.toMatchObject({
      response: { status: 503 },
    });
    expect(mockClient.get).toHaveBeenCalledTimes(1);
  });

  it('names the action, the status and the DomainTools message in the thrown error', async () => {
    const message = 'The authenticated account does not have permission to access this resource.';
    mockClient.get.mockRejectedValue(httpError(403, { error: { code: 403, message } }));

    await expect(run('irisInvestigate', { domain: 'example.com' })).rejects.toMatchObject({
      message: `irisInvestigate failed (HTTP 403): ${message}`,
      response: { status: 403 },
    });
  });

  it('accepts an email of 254 characters and rejects 255', () => {
    const email = (length: number) => `${'a'.repeat(64)}@${'b'.repeat(length - 69)}.com`;
    expect(parse('irisInvestigate', { email: email(254) }).success).toBe(true);
    expect(parse('irisInvestigate', { email: email(255) }).success).toBe(false);
  });

  it('accepts a page size of 1 to 100 and a position of up to 1024 characters', () => {
    expect(parse('irisInvestigate', { domain: 'example.com', pageSize: 100 }).success).toBe(true);
    expect(parse('irisInvestigate', { domain: 'example.com', pageSize: 101 }).success).toBe(false);
    expect(
      parse('irisPivot', { pivotType: 'ip', value: '192.0.2.10', pageSize: 101 }).success
    ).toBe(false);
    expect(parse('irisInvestigate', { domain: 'example.com', pageSize: 0 }).success).toBe(false);
    const position = (length: number) => ({ domain: 'example.com', position: 'p'.repeat(length) });
    expect(parse('irisInvestigate', position(1024)).success).toBe(true);
    expect(parse('irisInvestigate', position(1025)).success).toBe(false);
  });

  it('names the action when the indicator is missing or given twice', () => {
    for (const input of [{}, { domain: 'example.com', ip: '192.0.2.10' }]) {
      const result = parse('irisInvestigate', input);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0].message).toBe(
        'irisInvestigate needs exactly one of domain, ip, email'
      );
    }
  });
});

describe('irisPivot', () => {
  it('sends the value under the pivot attribute name', async () => {
    const answer = { response: { limit_exceeded: true, total_count: 12000 } };
    mockClient.get.mockResolvedValue(ok(answer));

    const result = await run('irisPivot', { pivotType: 'ssl_hash', value: 'a'.repeat(40) });

    expect(sentGetUrl()).toBe(
      `${API}/v1/iris-investigate/?ssl_hash=${'a'.repeat(40)}&page_size=10`
    );
    expect(result).toEqual(answer);
  });

  it('passes the position for the next page', async () => {
    mockClient.get.mockResolvedValue(ok({ response: { results: [] } }));

    await run('irisPivot', {
      pivotType: 'registrant_org',
      value: 'Example Org',
      pageSize: 50,
      position: 'pos-3',
    });

    expect(sentGetUrl()).toBe(
      `${API}/v1/iris-investigate/?registrant_org=Example+Org&page_size=50&position=pos-3`
    );
  });
});

describe('enrichDomain', () => {
  it('takes 1 to 100 domains', () => {
    const domains = (length: number) => Array.from({ length }, (_, i) => `d${i}.com`);
    expect(parse('enrichDomain', { domains: domains(100) }).success).toBe(true);
    expect(parse('enrichDomain', { domains: domains(101) }).success).toBe(false);
    expect(parse('enrichDomain', { domains: [] }).success).toBe(false);
  });

  it('sends the domains comma-separated in one domain parameter', async () => {
    const answer = { response: { results: [{ domain: 'example.com' }], missing_domains: [] } };
    mockClient.get.mockResolvedValue(ok(answer));

    const result = await run('enrichDomain', {
      domains: ['example.com', 'example.net'],
      parsedWhois: false,
    });

    expect(sentGetUrl()).toBe(
      `${API}/v1/iris-enrich/?domain=example.com,example.net&parsed_whois=false`
    );
    expect(result).toEqual(answer);
  });

  it('throws the vendor error when the account lacks Iris Enrich', async () => {
    mockClient.get.mockRejectedValue(httpError(403));

    await expect(run('enrichDomain', { domains: ['example.com'] })).rejects.toMatchObject({
      response: { status: 403 },
    });
  });
});

describe('enrichDomain domains without a profile', () => {
  it('returns the domains DomainTools has no profile for as data', async () => {
    const answer = {
      response: { results: [{ domain: 'example.com' }], missing_domains: ['no-profile.example'] },
    };
    mockClient.get.mockResolvedValue(ok(answer));

    const result = await run('enrichDomain', { domains: ['example.com', 'no-profile.example'] });

    expect(result).toEqual(answer);
  });
});

describe('irisInvestigate too many matches', () => {
  it('returns a 200 answer that carries error code 413 as data', async () => {
    const answer = { response: { error: { code: 413 }, limit_exceeded: true } };
    mockClient.get.mockResolvedValue(ok(answer));

    await expect(run('irisInvestigate', { email: 'owner@example.com' })).resolves.toEqual(answer);
  });
});

describe('Iris actions', () => {
  it('offers every Iris action to agents as a read tool', () => {
    for (const action of ['irisInvestigate', 'irisPivot', 'enrichDomain']) {
      expect(DomainToolsConnector.actions[action]).toMatchObject({ isTool: true, scope: 'read' });
    }
  });
});
