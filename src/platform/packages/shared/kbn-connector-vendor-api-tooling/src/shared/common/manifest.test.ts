/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { toResponseFixtures, vendorApiFixturesSchema } from './fixtures';
import type { VendorApiManifest } from './manifest';
import { parseManifest, serializeManifest, SOURCE_NAME_PATTERN } from './manifest';

const manifest: VendorApiManifest = {
  sources: {
    v2: {
      format: 'openapi',
      url: 'https://example.com/v2.json',
      fetchedAt: '2026-10-07T00:00:00Z',
    },
    v1: {
      format: 'swagger',
      url: 'https://example.com/v1.json',
      apiVersion: '1.0',
      fetchedAt: '2026-10-07T00:00:00Z',
    },
  },
  operations: {
    search: [
      {
        source: 'v1',
        method: 'get',
        path: '/search',
        pagination: {
          style: 'cursor',
          request: { cursorParam: 'cursor' },
          response: { itemsPath: 'results', nextPath: 'next' },
        },
      },
    ],
    tags: [{ source: 'v1', method: 'get', path: '/tags', pagination: 'none' }],
  },
  unmatched: {
    mute: [{ method: 'post', path: '/v1/mute', reason: 'Missing from the spec' }],
    play: [
      { method: 'post', path: '/v1/plays/{id}/run', reason: 'End of life', status: 'removed' },
    ],
  },
};

const withPagination = (pagination: unknown) => ({
  ...manifest,
  operations: { search: [{ source: 'v1', method: 'get', path: '/search', pagination }] },
});

describe('serializeManifest', () => {
  it('sorts keys at every depth and round-trips', () => {
    const json = serializeManifest(manifest);

    expect(json.indexOf('"v1"')).toBeLessThan(json.indexOf('"v2"'));
    expect(json.indexOf('"apiVersion"')).toBeLessThan(json.indexOf('"format"'));
    expect(json.endsWith('}\n')).toBe(true);
    expect(parseManifest(json)).toEqual(manifest);
    expect(serializeManifest(parseManifest(json))).toBe(json);
  });

  it('accepts a next_url descriptor without a request, for opaque next links', () => {
    const opaque = withPagination({
      style: 'next_url',
      response: { itemsPath: 'value', nextPath: 'nextLink' },
    }) as VendorApiManifest;

    expect(parseManifest(serializeManifest(opaque))).toEqual(opaque);
  });

  const lastItemCursor = {
    style: 'cursor',
    request: { cursorParam: 'search_after' },
    response: { in: 'last_item', itemsPath: 'results', nextPath: 'sort' },
  };

  it('accepts a cursor held in the last item', () => {
    const declared = withPagination(lastItemCursor) as VendorApiManifest;

    expect(parseManifest(serializeManifest(declared))).toEqual(declared);
  });

  it('rejects an end signal for a cursor held in the last item, which has none', () => {
    const invalid = withPagination({ ...lastItemCursor, end: 'null' }) as VendorApiManifest;

    expect(() => serializeManifest(invalid)).toThrow(
      'does not apply to a cursor held in the last item'
    );
  });

  it.each([
    ['an unknown field', { ...manifest, extra: true }],
    [
      'an unmatched request without a reason',
      { ...manifest, unmatched: { mute: [{ method: 'post', path: '/mute', reason: '' }] } },
    ],
    [
      'a pagination style with another style’s fields',
      withPagination({
        style: 'page',
        request: { cursorParam: 'cursor' },
        response: { itemsPath: '' },
      }),
    ],
    ['an unknown pagination value', withPagination('all')],
    [
      'an unknown unmatched status',
      {
        ...manifest,
        unmatched: { mute: [{ method: 'post', path: '/mute', reason: 'Gone', status: 'gone' }] },
      },
    ],
  ])('rejects %s', (_, invalid) => {
    expect(() => serializeManifest(invalid as VendorApiManifest)).toThrow();
  });
});

describe('source names', () => {
  it.each(['v1', 'users_v1beta1', 'rest_2022_11_28', 'cortex_search'])('accepts %s', (name) => {
    expect(SOURCE_NAME_PATTERN.test(name)).toBe(true);
  });

  it.each(['actionGroups', 'prometheusV1', '2022-11-28', 'users__v1', '_v1', 'v1_', 'V1'])(
    'rejects %s',
    (name) => {
      expect(SOURCE_NAME_PATTERN.test(name)).toBe(false);
    }
  );

  it('rejects a manifest whose source is not snake_case', () => {
    const { sources, ...rest } = manifest;
    const camelCase = { ...rest, sources: { actionGroups: sources.v1 } };

    expect(() => parseManifest(JSON.stringify(camelCase))).toThrow(/lowercase snake_case/);
  });
});

describe('Markdown reference sources', () => {
  const withSource = (source: Record<string, unknown>) =>
    JSON.stringify({
      ...manifest,
      sources: { docs: { fetchedAt: '2026-10-07T00:00:00Z', ...source } },
    });

  it('accepts a Markdown reference with the pages to fetch', () => {
    const json = withSource({
      format: 'databricks-markdown',
      url: 'https://docs.databricks.com/api/llms.txt',
      pages: ['workspace/jobs/'],
    });

    expect(parseManifest(json).sources.docs.pages).toEqual(['workspace/jobs/']);
  });

  it('rejects pages on other sources, and an empty list of pages', () => {
    expect(() =>
      parseManifest(withSource({ format: 'openapi', url: 'https://x.com/a.json', pages: ['a/'] }))
    ).toThrow(
      'applies to Markdown, Tenable.sc, Qualys and JSON-RPC references, and JSON-RPC, Tenable.sc and Qualys references need it'
    );
    expect(() =>
      parseManifest(
        withSource({ format: 'brave-markdown', url: 'https://x.com/llms.txt', pages: [] })
      )
    ).toThrow();
  });
});

describe('HTML reference sources', () => {
  const withSource = (source: Record<string, unknown>) =>
    JSON.stringify({
      ...manifest,
      sources: { docs: { fetchedAt: '2026-10-07T00:00:00Z', ...source } },
    });

  it.each([
    [
      'threatq-html',
      'https://helpcenter.threatq.com/assets/HTML/api/ThreatQ_REST_API_Reference_v6.16.0.html',
    ],
    ['otx-html', 'https://otx.alienvault.com/assets/static/external_api.html'],
    ['abuseipdb-html', 'https://docs.abuseipdb.com/'],
    ['duo-html', 'https://duo.com/docs/adminapi'],
    [
      'servicenow-markdown',
      'https://raw.githubusercontent.com/ServiceNow/ServiceNowDocs/HEAD/markdown/api-reference/rest-apis/c_TableAPI.md',
    ],
  ])('accepts a %s page as a source', (format, url) => {
    expect(parseManifest(withSource({ format, url })).sources.docs.format).toBe(format);
  });

  it('takes no pages, which only Markdown, Tenable.sc and Qualys references have', () => {
    expect(() =>
      parseManifest(
        withSource({ format: 'threatq-html', url: 'https://x.com/a.html', pages: ['a/'] })
      )
    ).toThrow(
      'applies to Markdown, Tenable.sc, Qualys and JSON-RPC references, and JSON-RPC, Tenable.sc and Qualys references need it'
    );
  });

  it.each([
    ['tenable-sc-html', 'https://docs.tenable.com/security-center/api/'],
    ['qualys-reference-html', 'https://docs.qualys.com/en/vm/qweb-all-api/mergedProjects/'],
  ])('requires the pages of a %s reference', (format, url) => {
    expect(() => parseManifest(withSource({ format, url }))).toThrow(
      'Tenable.sc and Qualys references need it'
    );
  });

  it.each([
    ['tenable-sc-html', 'https://docs.tenable.com/security-center/api/', 'Scan.htm'],
    [
      'qualys-reference-html',
      'https://docs.qualys.com/en/vm/qweb-all-api/mergedProjects/',
      'qapi-scan/vm_scans/list_vm_scans.htm',
    ],
  ])('takes the pages of the operations of a %s reference', (format, url, page) => {
    const { docs } = parseManifest(withSource({ format, url, pages: [page] })).sources;

    expect(docs).toMatchObject({ format, pages: [page] });
  });
});

describe('MCP sources', () => {
  const withSource = (source: Record<string, unknown>) =>
    JSON.stringify({
      ...manifest,
      sources: { mcp: { fetchedAt: '2026-10-07T00:00:00Z', ...source } },
    });

  const mcp = {
    format: 'mcp',
    url: 'https://vendor.example.com/toolsnaps/',
    endpoints: ['https://vendor.example.com/mcp'],
  };

  it('accepts the tool documents a vendor publishes one per tool', () => {
    const json = withSource({ ...mcp, tools: ['get_me.json', 'search.json'] });

    expect(parseManifest(json).sources.mcp.tools).toEqual(['get_me.json', 'search.json']);
  });

  it('rejects tools on other sources, and an empty list of tools', () => {
    expect(() =>
      parseManifest(
        withSource({
          format: 'graphql',
          url: 'https://x.com/schema.graphql',
          endpoints: ['https://x.com/graphql'],
          tools: ['a.json'],
        })
      )
    ).toThrow('only applies to MCP sources');
    expect(() => parseManifest(withSource({ ...mcp, tools: [] }))).toThrow();
  });

  it('accepts a captured source, which needs a note saying what capturing it took', () => {
    const note = 'The server answers initialize with 401; captured with a developer token.';

    expect(parseManifest(withSource({ ...mcp, captured: true, note })).sources.mcp).toMatchObject({
      captured: true,
      note,
    });
    expect(() => parseManifest(withSource({ ...mcp, captured: true }))).toThrow(
      /A captured source needs a/
    );
  });

  it('accepts an authenticated source, which is fetched, so it cannot also be captured', () => {
    const openapi = { format: 'openapi', url: 'https://vendor.example.com/v1/openapi.json' };
    const authenticated = { secret: 'box', scheme: 'Token' };

    expect(parseManifest(withSource({ ...openapi, authenticated })).sources.mcp).toMatchObject({
      authenticated,
    });
    expect(() =>
      parseManifest(withSource({ ...openapi, authenticated: { secret: 'Box Key' } }))
    ).toThrow(/lowercase snake_case/);
    expect(() =>
      parseManifest(
        withSource({ ...openapi, authenticated, captured: true, note: 'Captured by hand.' })
      )
    ).toThrow(/captured or authenticated, not both/);
  });

  it('takes an OAuth client only with an https token URL', () => {
    const openapi = { format: 'openapi', url: 'https://vendor.example.com/v1/openapi.json' };
    const oauth = { grant: 'client_credentials', tokenUrl: 'https://vendor.example.com/token' };

    expect(() =>
      parseManifest(withSource({ ...openapi, authenticated: { secret: 'x', oauth } }))
    ).not.toThrow();
    expect(() =>
      parseManifest(
        withSource({
          ...openapi,
          authenticated: {
            secret: 'x',
            oauth: { ...oauth, tokenUrl: 'http://vendor.example.com/t' },
          },
        })
      )
    ).toThrow(/has to be https/);
    expect(() =>
      parseManifest(
        withSource({
          ...openapi,
          authenticated: { secret: 'x', oauth: { ...oauth, grant: 'password' } },
        })
      )
    ).toThrow();
  });

  it('takes a fetch kind only where it fits the format', () => {
    const graphql = {
      format: 'graphql',
      url: 'https://x.com/graphql',
      endpoints: ['https://x.com/graphql'],
    };

    expect(() =>
      parseManifest(
        withSource({ ...graphql, authenticated: { secret: 'x', fetch: 'introspection' } })
      )
    ).not.toThrow();
    expect(() =>
      parseManifest(withSource({ ...graphql, authenticated: { secret: 'x', fetch: 'tools_list' } }))
    ).toThrow(/introspection is for GraphQL/);
    expect(() =>
      parseManifest(
        withSource({
          ...mcp,
          tools: ['a.json'],
          authenticated: { secret: 'x', fetch: 'tools_list' },
        })
      )
    ).toThrow(/tools_list for MCP sources without/);
  });

  it('accepts a pinned source, which needs a note saying why it cannot follow the vendor', () => {
    const openapi = { format: 'openapi', url: 'https://vendor.example.com/v1/openapi.json' };
    const note = 'The vendor publishes a file per release and no URL for the latest.';

    expect(parseManifest(withSource({ ...openapi, pinned: true, note })).sources.mcp).toMatchObject(
      { pinned: true, note }
    );
    expect(() => parseManifest(withSource({ ...openapi, pinned: true }))).toThrow(
      /A pinned source needs a/
    );
  });

  it('accepts a latest page whose pattern finds a version in the URL, and rejects one that does not', () => {
    const openapi = { format: 'openapi', url: 'https://vendor.example.com/v1.2/openapi.json' };
    const latest = { url: 'https://vendor.example.com/', pattern: '/(v\\d+\\.\\d+)/' };

    expect(parseManifest(withSource({ ...openapi, latest })).sources.mcp.latest).toEqual(latest);
    for (const pattern of ['/(v\\d+\\.\\d+)/x', '/v\\d+\\.\\d+/']) {
      expect(() =>
        parseManifest(withSource({ ...openapi, latest: { ...latest, pattern } }))
      ).toThrow(/capture group that finds a version/);
    }
  });

  it('says so when a latest pattern is not a regular expression', () => {
    const openapi = { format: 'openapi', url: 'https://vendor.example.com/v1.2/openapi.json' };
    const latest = { url: 'https://vendor.example.com/', pattern: '(' };

    expect(() => parseManifest(withSource({ ...openapi, latest }))).toThrow(
      /a valid regular expression/
    );
  });

  it('rejects a source that is both captured and pinned', () => {
    expect(() =>
      parseManifest(withSource({ ...mcp, captured: true, pinned: true, note: 'Both.' }))
    ).toThrow(/captured or pinned, not both/);
  });

  it('rejects a captured source with a "latest"', () => {
    const latest = { url: 'https://example.com/releases', pattern: '(example)' };
    expect(() =>
      parseManifest(withSource({ ...mcp, captured: true, latest, note: 'Captured.' }))
    ).toThrow(/A captured source has no/);
  });

  it('accepts where the newer version is and that the connector sends it, and checks both', () => {
    const openapi = { format: 'openapi', url: 'https://vendor.example.com/v1.2/openapi.json' };
    const latest = {
      url: 'https://vendor.example.com/',
      pattern: '/(v\\d+\\.\\d+)/',
      next: 'https://vendor.example.com/{version}/openapi.json',
      sentByConnector: true,
    };

    expect(parseManifest(withSource({ ...openapi, latest })).sources.mcp.latest).toEqual(latest);
    for (const wrong of [
      { next: 'https://vendor.example.com/v2/openapi.json' },
      // The pattern finds no version in the URL this gives.
      { next: 'https://vendor.example.com/releases/{version}.json' },
      { sentByConnector: false },
    ]) {
      expect(() =>
        parseManifest(withSource({ ...openapi, latest: { ...latest, ...wrong } }))
      ).toThrow();
    }
  });
});

describe('fixtures', () => {
  it('converts response overrides to emulator fixtures', () => {
    const fixtures = vendorApiFixturesSchema.parse({
      getCard: {
        input: { cardId: '5f0c1e2d3b4a596877665544' },
        queries: [{ method: 'POST', path: '/cards/search' }],
        responses: [{ source: 'v1', method: 'GET', path: '/cards/{id}', status: 200, body: {} }],
      },
    });

    expect(toResponseFixtures(fixtures.getCard.responses)).toEqual([
      {
        operation: { source: 'v1', method: 'GET', path: '/cards/{id}' },
        response: { status: 200, body: {} },
      },
    ]);
  });

  it('rejects unknown fields', () => {
    expect(() => vendorApiFixturesSchema.parse({ getCard: { readOnly: true } })).toThrow();
  });
});
