/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { loadAllowlist, isAllowlisted } from './load_allowlist';
import { writeFileSync, unlinkSync, mkdirSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

const prUrl = 'https://github.com/elastic/kibana/pull/1';

describe('loadAllowlist', () => {
  const testDir = join(tmpdir(), 'kbn-api-contracts-test');
  const testAllowlistPath = join(testDir, 'test-allowlist.json');

  beforeAll(() => {
    mkdirSync(testDir, { recursive: true });
  });

  afterAll(() => {
    try {
      rmSync(testDir, { recursive: true });
    } catch {
      // ignore cleanup errors
    }
  });

  afterEach(() => {
    try {
      unlinkSync(testAllowlistPath);
    } catch {
      // ignore if file doesn't exist
    }
  });

  it('returns empty entries when file does not exist', () => {
    const result = loadAllowlist('/nonexistent/path/allowlist.json');

    expect(result.entries).toEqual([]);
  });

  it('loads and parses allowlist file', () => {
    const allowlist = {
      entries: [
        {
          path: '/api/saved_objects/{type}/{id}',
          method: 'delete',
          reason: 'Intentional removal',
          approvedBy: 'test-user',
          prUrl,
        },
      ],
    };

    writeFileSync(testAllowlistPath, JSON.stringify(allowlist));
    const result = loadAllowlist(testAllowlistPath);

    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].path).toBe('/api/saved_objects/{type}/{id}');
    expect(result.entries[0].method).toBe('delete');
  });

  it('filters out expired entries', () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);

    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);

    const allowlist = {
      entries: [
        {
          path: '/api/expired',
          method: 'get',
          reason: 'Expired entry',
          approvedBy: 'test-user',
          prUrl,
          expiresAt: yesterday.toISOString().split('T')[0],
        },
        {
          path: '/api/active',
          method: 'get',
          reason: 'Active entry',
          approvedBy: 'test-user',
          prUrl,
          expiresAt: tomorrow.toISOString().split('T')[0],
        },
        {
          path: '/api/no-expiry',
          method: 'get',
          reason: 'No expiration',
          approvedBy: 'test-user',
          prUrl,
        },
      ],
    };

    writeFileSync(testAllowlistPath, JSON.stringify(allowlist));
    const result = loadAllowlist(testAllowlistPath);

    expect(result.entries).toHaveLength(2);
    expect(result.entries.map((e) => e.path)).toEqual(['/api/active', '/api/no-expiry']);
  });

  it('rejects a source on an oasdiff rule, which could never match', () => {
    const allowlist = {
      entries: [
        {
          path: '/api/fleet/outputs',
          method: 'post',
          reason: 'Approved removal',
          approvedBy: 'test-user',
          prUrl,
          oasdiffId: 'request-property-removed',
          source: '/components/schemas/Output/properties/name',
        },
      ],
    };

    writeFileSync(testAllowlistPath, JSON.stringify(allowlist));

    expect(() => loadAllowlist(testAllowlistPath)).toThrow(
      'Remove "source" from: POST /api/fleet/outputs (request-property-removed)'
    );
  });

  it('accepts a source on a kbn: rule', () => {
    const allowlist = {
      entries: [
        {
          path: '/api/data_views/data_view',
          method: 'post',
          reason: 'Intentional tightening',
          approvedBy: 'test-user',
          prUrl,
          oasdiffId: 'kbn:request-additional-properties-tightened',
          source: '/components/schemas/Data_views_create_data_view_request_object',
        },
      ],
    };

    writeFileSync(testAllowlistPath, JSON.stringify(allowlist));

    expect(loadAllowlist(testAllowlistPath).entries).toHaveLength(1);
  });

  it.each([
    ['is missing', undefined],
    ['has the wrong protocol', 'http://github.com/elastic/kibana/pull/1'],
    ['has the wrong host', 'https://example.com/elastic/kibana/pull/1'],
    ['has the wrong path', 'https://github.com/elastic/kibana/issues/1'],
    ['has a query', 'https://github.com/elastic/kibana/pull/1?tab=files'],
    ['has a fragment', 'https://github.com/elastic/kibana/pull/1#discussion'],
    ['has credentials', 'https://user:pass@github.com/elastic/kibana/pull/1'],
    ['has a non-numeric PR number', 'https://github.com/elastic/kibana/pull/1a'],
    ['has no PR number', 'https://github.com/elastic/kibana/pull/'],
    ['points at a PR tab', 'https://github.com/elastic/kibana/pull/1/files'],
  ])('rejects an entry whose prUrl %s', (_case, invalidPrUrl) => {
    const allowlist = {
      entries: [
        {
          path: '/api/fleet/outputs',
          method: 'post',
          reason: 'Approved removal',
          approvedBy: 'test-user',
          prUrl: invalidPrUrl,
          oasdiffId: 'request-property-removed',
        },
      ],
    };

    writeFileSync(testAllowlistPath, JSON.stringify(allowlist));

    expect(() => loadAllowlist(testAllowlistPath)).toThrow(
      'Fix it on: POST /api/fleet/outputs (request-property-removed)'
    );
  });

  it('loads the repository allowlist', () => {
    expect(() => loadAllowlist()).not.toThrow();
  });
});

describe('isAllowlisted', () => {
  it('returns true for matching path and method', () => {
    const allowlist = {
      entries: [
        {
          path: '/api/saved_objects/{type}/{id}',
          method: 'delete',
          reason: 'Test',
          approvedBy: 'test-user',
          prUrl,
        },
      ],
    };

    expect(isAllowlisted(allowlist, '/api/saved_objects/{type}/{id}', 'delete')).toBe(true);
    expect(isAllowlisted(allowlist, '/api/saved_objects/{type}/{id}', 'DELETE')).toBe(true);
  });

  it('returns false for non-matching path', () => {
    const allowlist = {
      entries: [
        {
          path: '/api/saved_objects/{type}/{id}',
          method: 'delete',
          reason: 'Test',
          approvedBy: 'test-user',
          prUrl,
        },
      ],
    };

    expect(isAllowlisted(allowlist, '/api/other/path', 'delete')).toBe(false);
  });

  it('returns false for non-matching method', () => {
    const allowlist = {
      entries: [
        {
          path: '/api/saved_objects/{type}/{id}',
          method: 'delete',
          reason: 'Test',
          approvedBy: 'test-user',
          prUrl,
        },
      ],
    };

    expect(isAllowlisted(allowlist, '/api/saved_objects/{type}/{id}', 'get')).toBe(false);
  });

  it('returns false for empty allowlist', () => {
    const allowlist = { entries: [] };

    expect(isAllowlisted(allowlist, '/api/any/path', 'get')).toBe(false);
  });

  it('legacy entry (no oasdiffId/source) matches any change on the same endpoint', () => {
    const allowlist = {
      entries: [
        {
          path: '/api/fleet/outputs',
          method: 'post',
          reason: 'Legacy entry',
          approvedBy: 'test-user',
          prUrl,
        },
      ],
    };

    expect(
      isAllowlisted(
        allowlist,
        '/api/fleet/outputs',
        'post',
        'request-property-removed',
        '/components/schemas/Output/properties/name'
      )
    ).toBe(true);
    expect(
      isAllowlisted(
        allowlist,
        '/api/fleet/outputs',
        'post',
        'response-optional-property-removed',
        '/components/schemas/Output/properties/type'
      )
    ).toBe(true);
  });

  it('scoped entry with oasdiffId matches only the intended change', () => {
    const allowlist = {
      entries: [
        {
          path: '/api/fleet/outputs',
          method: 'post',
          reason: 'Only suppress property removal',
          approvedBy: 'test-user',
          prUrl,
          oasdiffId: 'request-property-removed',
        },
      ],
    };

    expect(
      isAllowlisted(
        allowlist,
        '/api/fleet/outputs',
        'post',
        'request-property-removed',
        '/some/source'
      )
    ).toBe(true);
    expect(
      isAllowlisted(
        allowlist,
        '/api/fleet/outputs',
        'post',
        'response-optional-property-removed',
        '/some/source'
      )
    ).toBe(false);
  });

  it('scoped entry with source matches only the intended location', () => {
    const allowlist = {
      entries: [
        {
          path: '/api/fleet/outputs',
          method: 'post',
          reason: 'Only suppress this specific location',
          approvedBy: 'test-user',
          prUrl,
          source: '/components/schemas/Output/properties/name',
        },
      ],
    };

    expect(
      isAllowlisted(
        allowlist,
        '/api/fleet/outputs',
        'post',
        'request-property-removed',
        '/components/schemas/Output/properties/name'
      )
    ).toBe(true);
    expect(
      isAllowlisted(
        allowlist,
        '/api/fleet/outputs',
        'post',
        'request-property-removed',
        '/components/schemas/Output/properties/type'
      )
    ).toBe(false);
  });

  it('scoped entry with both oasdiffId and source requires both to match', () => {
    const allowlist = {
      entries: [
        {
          path: '/api/fleet/outputs',
          method: 'post',
          reason: 'Fully scoped',
          approvedBy: 'test-user',
          prUrl,
          oasdiffId: 'request-property-removed',
          source: '/components/schemas/Output/properties/name',
        },
      ],
    };

    expect(
      isAllowlisted(
        allowlist,
        '/api/fleet/outputs',
        'post',
        'request-property-removed',
        '/components/schemas/Output/properties/name'
      )
    ).toBe(true);
    expect(
      isAllowlisted(
        allowlist,
        '/api/fleet/outputs',
        'post',
        'request-property-removed',
        '/components/schemas/Output/properties/type'
      )
    ).toBe(false);
    expect(
      isAllowlisted(
        allowlist,
        '/api/fleet/outputs',
        'post',
        'response-optional-property-removed',
        '/components/schemas/Output/properties/name'
      )
    ).toBe(false);
  });
});
