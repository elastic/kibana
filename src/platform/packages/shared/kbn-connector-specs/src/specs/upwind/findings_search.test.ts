/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  V1,
  V2,
  httpError,
  ok,
  parseInput,
  request,
  resetMocksAroundEachTest,
  run,
  sent,
} from './test_helpers';

resetMocksAroundEachTest();

const SEARCHES = [
  ['searchApiEndpoints', '/api-security/endpoints/search'],
  ['listVulnerabilityFindings', '/vulnerabilities/findings/search'],
  ['searchAsmFindings', '/asm/findings/search'],
] as const;

/** Largest page and the page size sent when the caller sets none (undefined: the vendor default). */
const LIMITS: Record<string, { max: number; sentByDefault?: number }> = {
  searchApiEndpoints: { max: 100 },
  listVulnerabilityFindings: { max: 50, sentByDefault: 10 },
  searchAsmFindings: { max: 100 },
};

const SORTS: Record<string, string> = {
  searchApiEndpoints: 'last_24h_request_count:desc,first_seen_time',
  listVulnerabilityFindings: 'severity:desc,epss_severity,first_seen_time:asc',
  searchAsmFindings: 'impact_level,mode:asc,last_evaluation_time:desc',
};

const PAGES: Record<string, unknown[]> = {
  searchApiEndpoints: [
    {
      id: 'rt-001',
      method: 'GET',
      uri: '/api/users/{id}',
      domains: ['api.example.com'],
      upwind_asset_id: 'uwr-7b60df758b41921178f3aa5c8921e794',
      first_seen_time: '2026-11-01T00:00:00Z',
      last_seen_time: '2026-12-01T00:00:00Z',
      risk_overview: { authentication: { state: 'authenticated' } },
    },
  ],
  listVulnerabilityFindings: [
    {
      id: 'vf-1',
      first_seen_time: '2026-11-01T00:00:00Z',
      package: { name: 'openssl', version: '3.0.1', in_use: true },
      resource: { name: 'checkout', type: 'kubernetes_deployment', upwind_asset_id: 'uwr-1' },
      vulnerability: { name: 'CVE-2024-0001', severity: 'high', exploitable: true },
      remediation: [{ type: 'official_fix', data: { fixed_in_version: '3.0.2' } }],
    },
  ],
  searchAsmFindings: [
    {
      id: 'af-0c1ca7ded2cb6ce5',
      type: 'api',
      impact_level: 'actively_exploited',
      mode: 'read',
      upwind_asset_id: 'uwr-7b60df758b41921178f3aa5c8921e794',
      domains: ['api.example.com'],
      endpoint_http_method: 'get',
      endpoint_uri: '/api/users/{id}',
    },
  ],
};

describe.each(SEARCHES)('Upwind %s', (action, route) => {
  const condition = { field: 'upwind_asset_id', operator: 'eq', value: ['uwr-1'] };

  it('posts the conditions in the body and returns the items and the metadata', async () => {
    request.mockResolvedValueOnce(
      ok({ items: PAGES[action], metadata: { limit: 20, next_cursor: 'c-2' } })
    );
    const result = await run(action, { conditions: [condition] });
    expect(result).toEqual({ items: PAGES[action], metadata: { limit: 20, next_cursor: 'c-2' } });
    expect(sent()).toMatchObject({
      method: 'POST',
      url: `${V2}${route}`,
      data: { conditions: [condition] },
    });
  });

  it('sends an empty condition list when none is given, and only the default page size', async () => {
    request.mockResolvedValueOnce(ok({ items: [], metadata: {} }));
    await run(action, {});
    expect(sent().data).toEqual({ conditions: [] });
    expect(sent().params).toEqual({
      limit: LIMITS[action].sentByDefault,
      cursor: undefined,
      sort: undefined,
    });
  });

  it('sends limit, cursor and sort as query parameters, never in the body', async () => {
    request.mockResolvedValueOnce(ok({ items: [], metadata: {} }));
    await run(action, {
      conditions: [condition],
      limit: 50,
      cursor: 'c-1',
      sort: 'first_seen_time:desc',
    });
    expect(sent().params).toEqual({ limit: 50, cursor: 'c-1', sort: 'first_seen_time:desc' });
    expect(Object.keys(sent().data)).toEqual(['conditions']);
  });

  it('keeps the case of the values and the order of several values', async () => {
    request.mockResolvedValueOnce(ok({ items: [], metadata: {} }));
    const field = action === 'listVulnerabilityFindings' ? 'package_name' : 'cloud_provider';
    const value = ['AWS', 'aws', 'Gcp'];
    await run(action, { conditions: [{ field, operator: 'in', value }] });
    expect(sent().data.conditions).toEqual([{ field, operator: 'in', value }]);
  });

  it('follows the page cursor: page two is requested with the cursor of page one', async () => {
    request
      .mockResolvedValueOnce(ok({ items: PAGES[action], metadata: { next_cursor: 'c-2' } }))
      .mockResolvedValueOnce(ok({ items: [], metadata: {} }));
    const first = await run(action, { limit: 1 });
    const second = await run(action, {
      limit: 1,
      cursor: (first as { metadata: { next_cursor: string } }).metadata.next_cursor,
    });
    expect(sent(1).params).toMatchObject({ limit: 1, cursor: 'c-2' });
    expect(second).toEqual({ items: [], metadata: {} });
  });

  it('flags a cursor that comes back unchanged instead of returning it', async () => {
    request.mockResolvedValueOnce(ok({ items: [], metadata: { next_cursor: 'c-1' } }));
    await expect(run(action, { cursor: 'c-1' })).resolves.toEqual({
      items: [],
      metadata: { repeatedCursor: true },
    });
  });

  it('sends several sort fields as one comma-separated sort parameter', async () => {
    request.mockResolvedValueOnce(ok({ items: [], metadata: {} }));
    await run(action, { sort: SORTS[action] });
    expect(sent().params.sort).toBe(SORTS[action]);
  });

  it('accepts the limit 1 and the largest page', () => {
    expect(parseInput(action, { limit: 1 }).success).toBe(true);
    expect(parseInput(action, { limit: LIMITS[action].max }).success).toBe(true);
  });

  it('refuses a limit of 0, one above the largest page, a fraction or a string before any request', () => {
    for (const limit of [0, LIMITS[action].max + 1, 1.5, '10']) {
      expect(parseInput(action, { limit }).success).toBe(false);
    }
    expect(request).not.toHaveBeenCalled();
  });

  it('refuses an empty value list with a clear message before any request', () => {
    const result = parseInput(action, {
      conditions: [{ field: 'upwind_asset_id', operator: 'eq', value: [] }],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe(
      'value must list at least one value; Upwind refuses an empty list'
    );
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    [
      'an unknown operator (exists)',
      [{ field: 'upwind_asset_id', operator: 'exists', value: ['x'] }],
    ],
    ['an unknown field', [{ field: 'not_a_field', operator: 'eq', value: ['x'] }]],
    ['a condition without values', [{ field: 'upwind_asset_id', operator: 'eq' }]],
    [
      'an extra key in a condition',
      [{ ...{ field: 'upwind_asset_id', operator: 'eq', value: ['x'] }, extra: 1 }],
    ],
  ])('refuses %s', (_what, conditions) => {
    expect(parseInput(action, { conditions }).success).toBe(false);
  });

  it('refuses a blank cursor, a sort over 64 characters and an unknown input', () => {
    expect(parseInput(action, { cursor: '  ' }).success).toBe(false);
    expect(parseInput(action, { sort: 'f'.repeat(65) }).success).toBe(false);
    expect(parseInput(action, { sort: 'f'.repeat(64) }).success).toBe(true);
    expect(parseInput(action, { unknown: 1 }).success).toBe(false);
  });

  it.each([400, 401, 403, 404, 429])('throws the platform error for %d', async (status) => {
    const failure = httpError(status, { message: 'vendor message' });
    request.mockRejectedValueOnce(failure);
    await expect(run(action, {})).rejects.toBe(failure);
  });

  it('puts no credential in the result', async () => {
    request.mockResolvedValueOnce(ok({ items: PAGES[action], metadata: {} }));
    const result = await run(action, {});
    expect(JSON.stringify(result)).not.toMatch(/unit-test-token|Bearer|client_secret/i);
  });
});

describe('Upwind listVulnerabilityFindings operators', () => {
  it.each(['eq', 'in', 'like', 'gte', 'lte'])('accepts the operator %s', (operator) => {
    expect(
      parseInput('listVulnerabilityFindings', {
        conditions: [{ field: 'package_name', operator, value: ['openssl'] }],
      }).success
    ).toBe(true);
  });

  it('refuses the operator gt, which the vulnerability search does not offer', () => {
    expect(
      parseInput('listVulnerabilityFindings', {
        conditions: [{ field: 'first_seen_time', operator: 'gt', value: ['2026-11-01T00:00:00Z'] }],
      }).success
    ).toBe(false);
  });

  it('sends boolean and number condition values as they are', async () => {
    request.mockResolvedValueOnce(ok({ items: [], metadata: {} }));
    await run('listVulnerabilityFindings', {
      conditions: [
        { field: 'exploitable', operator: 'eq', value: [true] },
        { field: 'cve_published_year', operator: 'gte', value: [2024] },
      ],
    });
    expect(sent().data.conditions.map((c: { value: unknown[] }) => c.value)).toEqual([
      [true],
      [2024],
    ]);
  });
});

describe('Upwind searchAsmFindings values', () => {
  it('sends the type, impact_level and mode values Upwind accepts as they are', async () => {
    const conditions = [
      { field: 'type', operator: 'in', value: ['api', 'cloud_exposure'] },
      { field: 'impact_level', operator: 'eq', value: ['public_exposure'] },
      { field: 'mode', operator: 'eq', value: ['read'] },
    ];
    request.mockResolvedValueOnce(ok({ items: [], metadata: {} }));
    await run('searchAsmFindings', { conditions });
    expect(sent().data).toEqual({ conditions });
  });
});

describe('Upwind getVulnerabilityFinding', () => {
  const finding = {
    id: 'vf-1',
    status: 'OPEN',
    first_seen_time: '2026-11-01T00:00:00Z',
    last_scan_time: '2026-12-01T00:00:00Z',
    source: 'SENSOR',
    vulnerability: { name: 'CVE-2024-0001', severity: 'HIGH', exploitable: true },
    package: { name: 'openssl', version: '3.0.1', in_use: true },
    resource: { name: 'checkout', type: 'kubernetes_deployment', upwind_asset_id: 'uwr-1' },
    remediation: [{ type: 'OFFICIAL_FIX', data: { fixed_in_version: '3.0.2' } }],
  };

  it('reads the finding from the v1 route with the ID as one encoded path segment', async () => {
    request.mockResolvedValueOnce(ok(finding));
    await expect(run('getVulnerabilityFinding', { findingId: 'vf-1' })).resolves.toEqual(finding);
    expect(sent()).toMatchObject({ method: 'GET', url: `${V1}/vulnerability-findings/vf-1` });
    expect(sent().data).toBeUndefined();
  });

  it.each(['a/b', '..', 'a?b', 'a#b', 'a%2Fb', 'a b', ''])(
    'refuses the finding ID %j before any request',
    (findingId) => {
      expect(parseInput('getVulnerabilityFinding', { findingId }).success).toBe(false);
      expect(request).not.toHaveBeenCalled();
    }
  );

  it('refuses a missing or oversized finding ID', () => {
    expect(parseInput('getVulnerabilityFinding', {}).success).toBe(false);
    expect(parseInput('getVulnerabilityFinding', { findingId: 'f'.repeat(129) }).success).toBe(
      false
    );
    expect(parseInput('getVulnerabilityFinding', { findingId: 'f'.repeat(128) }).success).toBe(
      true
    );
  });

  it('names the resource and the ID on 404', async () => {
    request.mockRejectedValueOnce(httpError(404));
    await expect(run('getVulnerabilityFinding', { findingId: 'vf-9' })).rejects.toThrow(
      'Upwind found no vulnerability finding with ID vf-9'
    );
  });

  it.each([400, 401, 403, 429])('throws the platform error for %d', async (status) => {
    const failure = httpError(status);
    request.mockRejectedValueOnce(failure);
    await expect(run('getVulnerabilityFinding', { findingId: 'vf-1' })).rejects.toBe(failure);
  });

  it('puts no credential in the result', async () => {
    request.mockResolvedValueOnce(ok(finding));
    const result = await run('getVulnerabilityFinding', { findingId: 'vf-1' });
    expect(JSON.stringify(result)).not.toMatch(/unit-test-token|Bearer|client_secret/i);
  });
});
