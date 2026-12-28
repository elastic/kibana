/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DomainToolsConnector } from './domaintools';
import {
  API,
  domainOfLength,
  httpError,
  mockClient,
  ok,
  parse,
  run,
  sentGetUrl,
} from './test_helpers';

describe('getDomainReputation', () => {
  it('scores one domain', async () => {
    const answer = { response: { domain: 'example.com', risk_score: 87, components: [] } };
    mockClient.get.mockResolvedValue(ok(answer));

    const result = await run('getDomainReputation', { domain: ' example.com ' });

    expect(sentGetUrl()).toBe(`${API}/v1/risk/?domain=example.com`);
    expect(result).toEqual(answer);
  });

  it('accepts a domain of 253 characters and rejects 254', () => {
    expect(parse('getDomainReputation', { domain: domainOfLength(253) }).success).toBe(true);
    expect(parse('getDomainReputation', { domain: domainOfLength(254) }).success).toBe(false);
  });

  it('throws a 404 for an unknown domain instead of returning a result', async () => {
    mockClient.get.mockRejectedValue(httpError(404, { error: { code: 404 } }));

    await expect(run('getDomainReputation', { domain: 'example.invalid' })).rejects.toMatchObject({
      response: { status: 404 },
    });
  });
});

describe('lookupWhois', () => {
  it('puts the query in one encoded path segment', async () => {
    mockClient.get.mockResolvedValue(ok({ response: { registrant: 'Example Org' } }));

    await run('lookupWhois', { query: '2001:db8::1' });

    expect(sentGetUrl()).toBe(`${API}/v1/2001%3Adb8%3A%3A1/whois/parsed/`);
  });

  it('refuses a query that is not one path segment', () => {
    for (const query of ['..', '.', 'a/b', 'a%2fb', 'a?b', 'a#b']) {
      expect(parse('lookupWhois', { query }).success).toBe(false);
    }
  });

  it('returns an unparsed record (206) as data', async () => {
    const answer = { response: { whois: { record: 'raw' } }, error: { code: 206 } };
    mockClient.get.mockResolvedValue(ok(answer, 206));

    await expect(run('lookupWhois', { query: 'example.com' })).resolves.toEqual(answer);
  });
});

describe('getReverseWhois', () => {
  it('always sends the mode, purchase by default', async () => {
    mockClient.get.mockResolvedValue(ok({ response: { domains: ['example.com'] } }));

    await run('getReverseWhois', { terms: 'admin@example.com|Example Org' });

    expect(sentGetUrl()).toBe(
      `${API}/v1/reverse-whois/?terms=admin%40example.com%7CExample+Org&mode=purchase`
    );
  });

  it('asks only for a quote with the filters', async () => {
    const answer = { response: { domain_count: { current: 3, historic: 9 }, report_price: {} } };
    mockClient.get.mockResolvedValue(ok(answer));

    const result = await run('getReverseWhois', {
      terms: 'Example Org',
      exclude: 'Other',
      scope: 'historic',
      mode: 'quote',
    });

    expect(sentGetUrl()).toBe(
      `${API}/v1/reverse-whois/?terms=Example+Org&exclude=Other&scope=historic&mode=quote`
    );
    expect(result).toEqual(answer);
  });
});

describe('lookupWhoisHistory', () => {
  it('reads one page of history with the chosen order and mode', async () => {
    const answer = { response: { record_count: 2, history: [{ date: '2026-01-01' }] } };
    mockClient.get.mockResolvedValue(ok(answer));

    const result = await run('lookupWhoisHistory', {
      domain: 'example.com',
      limit: 100,
      offset: 10,
      sort: 'date_asc',
      mode: 'list',
    });

    expect(sentGetUrl()).toBe(
      `${API}/v1/example.com/whois/history/?limit=100&offset=10&sort=date_asc&mode=list`
    );
    expect(result).toEqual(answer);
  });

  it('asks for 10 records by default', async () => {
    mockClient.get.mockResolvedValue(ok({ response: { record_count: 0, history: [] } }));

    await run('lookupWhoisHistory', { domain: 'example.com' });

    expect(sentGetUrl()).toBe(`${API}/v1/example.com/whois/history/?limit=10`);
  });
});

describe('getHostingHistory', () => {
  it('returns the hosting history as DomainTools sends it', async () => {
    mockClient.get.mockResolvedValue(
      ok({
        response: {
          domain_name: 'example.com',
          ip_history: [{ action: 'N', post_ip: '192.0.2.10' }],
          nameserver_history: [],
          registrar_history: [],
        },
      })
    );

    const result = await run('getHostingHistory', { domain: 'example.com' });

    expect(sentGetUrl()).toBe(`${API}/v1/example.com/hosting-history/`);
    expect(result).toEqual({
      response: {
        domain_name: 'example.com',
        ip_history: [{ action: 'N', post_ip: '192.0.2.10' }],
        nameserver_history: [],
        registrar_history: [],
      },
    });
  });

  it('refuses a domain that is not one path segment', () => {
    for (const domain of ['..', '.', 'a/b', 'a%2fb', 'a?b']) {
      expect(parse('getHostingHistory', { domain }).success).toBe(false);
    }
  });
});

describe('reverseIp', () => {
  it('lists the domains on an IP address', async () => {
    const answer = { response: { ip_addresses: { domain_count: 2, domain_names: ['a.com'] } } };
    mockClient.get.mockResolvedValue(ok(answer));

    const result = await run('reverseIp', { ip: '192.0.2.10', limit: 10000 });

    expect(sentGetUrl()).toBe(`${API}/v1/192.0.2.10/host-domains/?limit=10000`);
    expect(result).toEqual(answer);
  });

  it('uses the IP addresses of a domain and asks for 25 names by default', async () => {
    mockClient.get.mockResolvedValue(ok({ response: { ip_addresses: [] } }));

    await run('reverseIp', { domain: 'example.com' });

    expect(sentGetUrl()).toBe(`${API}/v1/example.com/reverse-ip/?limit=25`);
  });

  it('names the action when neither or both of ip and domain are given', () => {
    for (const input of [{}, { ip: '192.0.2.10', domain: 'example.com' }]) {
      expect(parse('reverseIp', input).error?.issues[0].message).toBe(
        'reverseIp needs exactly one of ip, domain'
      );
    }
  });
});

describe('getAccountInformation', () => {
  it('reads the account and its products', async () => {
    const answer = { response: { account: { active: true }, products: [{ id: 'iris-enrich' }] } };
    mockClient.get.mockResolvedValue(ok(answer));

    await expect(run('getAccountInformation', {})).resolves.toEqual(answer);
    expect(sentGetUrl()).toBe(`${API}/v1/account/`);
  });
});

describe('reverseIp for a domain with several addresses', () => {
  it('returns the ip_addresses list as received', async () => {
    const answer = {
      response: {
        ip_addresses: [
          { ip_address: '192.0.2.10', domain_count: 1, domain_names: ['example.com'] },
          { ip_address: '192.0.2.11', domain_count: 2, domain_names: ['example.com', 'a.com'] },
        ],
      },
    };
    mockClient.get.mockResolvedValue(ok(answer));

    await expect(run('reverseIp', { domain: 'example.com' })).resolves.toEqual(answer);
  });
});

describe('lookup actions', () => {
  it('offers every lookup action to agents as a read tool', () => {
    for (const action of [
      'getDomainReputation',
      'lookupWhois',
      'getReverseWhois',
      'lookupWhoisHistory',
      'getHostingHistory',
      'reverseIp',
      'getAccountInformation',
    ]) {
      expect(DomainToolsConnector.actions[action]).toMatchObject({ isTool: true, scope: 'read' });
    }
  });
});
