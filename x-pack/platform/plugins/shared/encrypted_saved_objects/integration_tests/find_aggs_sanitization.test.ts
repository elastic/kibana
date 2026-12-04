/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { setTimeout as delay } from 'timers/promises';

import type { SavedObjectsClientContract } from '@kbn/core/server';
import {
  createRootWithCorePlugins,
  createTestServers,
  request,
  type TestElasticsearchUtils,
} from '@kbn/core-test-helpers-kbn-server';

type KibanaRoot = ReturnType<typeof createRootWithCorePlugins>;
type KibanaStart = Awaited<ReturnType<KibanaRoot['start']>>;
type Source = Record<string, unknown>;
type TopHitsAggs = Record<string, estypes.AggregationsTopHitsAggregate>;

const PARAM = 'synthetics-param';
const MONITOR = 'synthetics-monitor';
const PRIVATE_SPACE = 'private-space';
const MARK = { restrictAggregations: { namespaces: true } };

const PARAM_PLAIN = { key: 'param-key', description: 'param' };
const PARAM_SECRETS = { value: 'param-secret' };
const MONITOR_PLAIN = { name: 'monitor', 'ssl.certificate': 'monitor-certificate' };
const MONITOR_SECRETS = { 'ssl.key': 'monitor-key', 'check.request.body': 'monitor-body' };

const findOverHttp = (root: KibanaRoot, aggs?: object) =>
  request.get(
    root,
    `/api/saved_objects/_find?type=${PARAM}&per_page=0${
      aggs ? `&aggs=${encodeURIComponent(JSON.stringify(aggs))}` : ''
    }`
  );

const waitForHttpAuthentication = async (root: KibanaRoot) => {
  const deadline = Date.now() + 60_000;
  while ((await findOverHttp(root)).status === 503) {
    if (Date.now() >= deadline) {
      throw new Error('GET /api/saved_objects/_find kept returning 503');
    }
    await delay(500);
  }
};

const startRoot = async (allowLegacyNamespaceAggregations: boolean) => {
  const root = createRootWithCorePlugins(
    { savedObjects: { unsafe: { allowLegacyNamespaceAggregations } } },
    { oss: false }
  );
  await root.preboot();
  await root.setup();
  const coreStart = await root.start();
  await waitForHttpAuthentication(root);
  return { root, coreStart };
};

const describeHttpFind = (getRoot: () => KibanaRoot, allowLegacy: boolean) =>
  describe('GET /api/saved_objects/_find', () => {
    it(`${
      allowLegacy ? 'returns' : 'hides'
    } namespaces in top_hits, and hides encrypted attributes`, async () => {
      const { body } = await findOverHttp(getRoot(), { top: { top_hits: { size: 10 } } }).expect(
        200
      );
      const [{ _source: source }] = body.aggregations.top.hits.hits;
      expect(source[PARAM]).toEqual(PARAM_PLAIN);
      expect(source.namespaces).toEqual(allowLegacy ? ['default', PRIVATE_SPACE] : undefined);
    });

    it(`${allowLegacy ? 'accepts' : 'refuses'} a cardinality on namespaces`, async () => {
      await findOverHttp(getRoot(), { a: { cardinality: { field: 'namespaces' } } }).expect(
        allowLegacy ? 200 : 400
      );
    });

    it('refuses a top_hits highlight', async () => {
      const { body } = await findOverHttp(getRoot(), {
        top: { top_hits: { highlight: { fields: { '*': {} } } } },
      }).expect(400);
      expect(body.message).toContain('highlight is not supported');
    });
  });

describe('_find aggregation sanitization with real extensions', () => {
  let esServer: TestElasticsearchUtils;

  beforeAll(async () => {
    const { startES } = createTestServers({ adjustTimeout: (t: number) => jest.setTimeout(t) });
    esServer = await startES();
  });

  afterAll(async () => {
    await esServer?.stop();
  });

  describe('with allowLegacyNamespaceAggregations off', () => {
    let root: KibanaRoot;
    let coreStart: KibanaStart;
    let client: SavedObjectsClientContract;

    const topHits = async (
      type: string | string[],
      options: estypes.AggregationsTopHitsAggregation = {},
      internalOptions: Partial<typeof MARK> = MARK
    ) => {
      const { aggregations } = await client.find<unknown, TopHitsAggs>(
        { type, perPage: 0, aggs: { top: { top_hits: { size: 10, sort: ['type'], ...options } } } },
        internalOptions
      );
      return aggregations?.top.hits.hits as Array<estypes.SearchHit<Source>>;
    };

    beforeAll(async () => {
      ({ root, coreStart } = await startRoot(false));
      client = coreStart.savedObjects.getUnsafeInternalClient();
      await client.create(
        PARAM,
        { ...PARAM_PLAIN, ...PARAM_SECRETS },
        { initialNamespaces: ['default', PRIVATE_SPACE], refresh: 'wait_for' }
      );
      await client.create(
        MONITOR,
        { ...MONITOR_PLAIN, ...MONITOR_SECRETS },
        { refresh: 'wait_for' }
      );
    });

    afterAll(async () => {
      await root?.shutdown();
    });

    it('removes the flat dotted keys of synthetics-monitor with _source.excludes alone, in a raw search', async () => {
      const { asInternalUser } = coreStart.elasticsearch.client;
      const search = jest.spyOn(asInternalUser, 'search');
      await topHits(MONITOR);
      const sanitized = search.mock.calls
        .map(([params]) => params?.aggs?.top?.top_hits)
        .find(Boolean);
      search.mockRestore();

      const rawSource = async (topHitsOptions?: estypes.AggregationsTopHitsAggregation) => {
        const { aggregations } = await asInternalUser.search<unknown, TopHitsAggs>({
          index: coreStart.savedObjects.getIndexForType(MONITOR),
          size: 0,
          query: { term: { type: MONITOR } },
          aggs: { top: { top_hits: { ...topHitsOptions } } },
        });
        return (aggregations?.top.hits.hits[0]._source as Source)[MONITOR];
      };

      expect(await rawSource()).toEqual({
        ...MONITOR_PLAIN,
        'ssl.key': expect.any(String),
        'check.request.body': expect.any(String),
      });
      expect(sanitized?._source).toEqual({
        excludes: expect.arrayContaining([`${MONITOR}.ssl.key`, `${MONITOR}.check.request.body`]),
      });
      expect(await rawSource(sanitized)).toEqual(MONITOR_PLAIN);
    });

    it("hides each type's own encrypted attributes and the namespaces, and keeps the rest", async () => {
      const hits = await topHits([PARAM, MONITOR]);
      expect(hits.map(({ _source: source }) => source)).toEqual([
        expect.objectContaining({ type: MONITOR, [MONITOR]: MONITOR_PLAIN }),
        expect.objectContaining({ type: PARAM, [PARAM]: PARAM_PLAIN }),
      ]);
      expect(hits.map(({ _source: source }) => source?.namespaces)).toEqual([undefined, undefined]);
    });

    it('hides the flat dotted keys when _source names only the type', async () => {
      const [{ _source: source }] = await topHits(MONITOR, { _source: [MONITOR] });
      expect(source).toEqual({ [MONITOR]: MONITOR_PLAIN });
    });

    it('returns no encrypted attribute in wildcard docvalue_fields and stored_fields', async () => {
      const [{ fields }] = await topHits(MONITOR, {
        docvalue_fields: [`${MONITOR}.*.keyword`],
        stored_fields: ['*'],
      });
      expect(Object.keys(fields ?? {})).toEqual([`${MONITOR}.name.keyword`]);
    });

    it.each([
      [{ sort: [`${PARAM}.value`] }, `${PARAM}.value`],
      [{ docvalue_fields: [`${MONITOR}.ssl.key`] }, `${MONITOR}.ssl.key`],
      [{ stored_fields: [`${MONITOR}.check.request.body`] }, `${MONITOR}.check.request.body`],
    ])('refuses %j', async (options, path) => {
      const result = topHits([PARAM, MONITOR], options);
      await expect(result).rejects.toMatchObject({ output: { statusCode: 400 } });
      await expect(result).rejects.toThrow(`Invalid attribute path: ${path}`);
    });

    it('keeps returning encrypted attributes and namespaces to calls without the mark', async () => {
      const [monitor, param] = await topHits([PARAM, MONITOR], {}, {});
      expect(monitor._source?.[MONITOR]).toEqual({
        ...MONITOR_PLAIN,
        'ssl.key': expect.any(String),
        'check.request.body': expect.any(String),
      });
      expect(param._source).toEqual(
        expect.objectContaining({
          namespaces: ['default', PRIVATE_SPACE],
          [PARAM]: { ...PARAM_PLAIN, value: expect.any(String) },
        })
      );
    });

    describeHttpFind(() => root, false);
  });

  describe('with allowLegacyNamespaceAggregations on', () => {
    let root: KibanaRoot;

    beforeAll(async () => {
      ({ root } = await startRoot(true));
    });

    afterAll(async () => {
      await root?.shutdown();
    });

    describeHttpFind(() => root, true);
  });
});
