/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { URL } from 'url';
import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type {
  ISavedObjectsRepository,
  SavedObjectsFindInternalOptions,
  SavedObjectsFindOptions,
} from '@kbn/core-saved-objects-api-server';
import { savedObjectsExtensionsMock } from '@kbn/core-saved-objects-api-server-mocks';
import { MAIN_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import type { Root } from '@kbn/core-root-server-internal';
import {
  createRootWithCorePlugins,
  createTestServers,
  request,
  type TestElasticsearchUtils,
} from '@kbn/core-test-helpers-kbn-server';

const TYPE = 'find_aggs';
/** The spaces a caller in the default space may search. `private` is not one of them. */
const SEARCHABLE_SPACES = ['default', 'space-a'];
const OBJECTS = [
  { id: 'shared', namespaces: ['default', 'private'] },
  { id: 'default-only', namespaces: ['default'] },
  { id: 'space-a-only', namespaces: ['space-a'] },
  { id: 'private-only', namespaces: ['private'] },
];
const MARK: SavedObjectsFindInternalOptions = { restrictAggregations: { namespaces: true } };

type Aggs = Record<string, estypes.AggregationsAggregationContainer>;
interface Hit {
  _source?: Record<string, unknown>;
  fields?: Record<string, unknown>;
}
interface TopHits {
  hits: { hits: Hit[] };
}
interface Buckets {
  buckets: Array<{ key: string; doc_count: number }>;
}

const nested = (aggs: Aggs): Aggs => ({ refs: { nested: { path: 'references' }, aggs } });
const backAtRoot = (aggs: Aggs): Aggs => nested({ back: { reverse_nested: {}, aggs } });
const spacesTerms = (include?: string[]): Aggs => ({
  spaces: { terms: { field: 'namespaces', ...(include && { include }) } },
});

/**
 * Proves the `_find` aggregation rules against Elasticsearch: what `top_hits` returns, the scope
 * of nested aggregations, and how `terms` on `namespaces` is scoped. The repository gets a stub
 * Spaces extension, since Core has none, and the mark that `GET /api/saved_objects/_find` passes.
 */
describe('Saved Objects find aggregations on _find calls', () => {
  let root: Root;
  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;
  let repository: ISavedObjectsRepository;

  const find = <A>(
    options: Omit<SavedObjectsFindOptions, 'type'>,
    internalOptions?: SavedObjectsFindInternalOptions
  ) => repository.find<unknown, A>({ type: TYPE, perPage: 0, ...options }, internalOptions);

  const topHits = async (aggs: Aggs, internalOptions?: SavedObjectsFindInternalOptions) => {
    const { aggregations } = await find<{ top: TopHits }>({ aggs }, internalOptions);
    return aggregations!.top.hits.hits;
  };

  const bucketKeys = async (
    aggs: Aggs,
    internalOptions?: SavedObjectsFindInternalOptions,
    options: Omit<SavedObjectsFindOptions, 'type'> = {}
  ) => {
    const { aggregations } = await find<{ spaces: Buckets }>({ aggs, ...options }, internalOptions);
    return aggregations!.spaces.buckets.map(({ key }) => key).sort();
  };

  beforeAll(async () => {
    const { startES } = createTestServers({ adjustTimeout: (t: number) => jest.setTimeout(t) });
    esServer = await startES();
    const { hostname, port } = new URL(esServer.hosts[0]);

    root = createRootWithCorePlugins({ elasticsearch: { hosts: [`http://${hostname}:${port}`] } });
    await root.preboot();
    const setup = await root.setup();
    setup.savedObjects.registerType({
      name: TYPE,
      hidden: false,
      namespaceType: 'multiple',
      mappings: { dynamic: false, properties: { title: { type: 'text' } } },
    });
    const start = await root.start();
    esClient = start.elasticsearch.client.asInternalUser;

    const spacesExtension = savedObjectsExtensionsMock.createSpacesExtension();
    spacesExtension.getCurrentNamespace.mockReturnValue(undefined);
    spacesExtension.getSearchableNamespaces.mockImplementation(async (namespaces) => {
      if (!namespaces) {
        return ['default'];
      }
      return namespaces.includes('*')
        ? SEARCHABLE_SPACES
        : namespaces.filter((namespace) => SEARCHABLE_SPACES.includes(namespace));
    });
    repository = start.savedObjects.createInternalRepository([], { spacesExtension });

    for (const { id, namespaces } of OBJECTS) {
      await esClient.index({
        index: MAIN_SAVED_OBJECT_INDEX,
        id: `${TYPE}:${id}`,
        document: {
          type: TYPE,
          namespaces,
          references: [{ type: 'ref', id: `${id}-ref`, name: 'ref_1' }],
          [TYPE]: { title: id },
        },
        refresh: 'wait_for',
      });
    }
  });

  afterAll(async () => {
    await root?.shutdown();
    await esServer?.stop();
  });

  describe('top_hits', () => {
    it.each([
      ['the default source', {}],
      ['a source that includes namespaces', { _source: ['namespaces', TYPE] }],
      ['stored_fields that name _source', { stored_fields: ['_source'], _source: false }],
      [
        'wildcard docvalue_fields and stored_fields',
        { docvalue_fields: ['type', 'name*'], stored_fields: ['*'] },
      ],
    ])('returns no namespaces for %s, but the rest of the object', async (_, options) => {
      const hits = await topHits({ top: { top_hits: { size: 10, ...options } } }, MARK);
      expect(hits).toHaveLength(2);
      for (const { _source = {}, fields = {} } of hits) {
        expect(_source).not.toHaveProperty('namespaces');
        expect(Object.keys(fields).filter((key) => key.startsWith('namespaces'))).toEqual([]);
      }
      if (!('docvalue_fields' in options)) {
        expect(hits[0]._source).toEqual(expect.objectContaining({ [TYPE]: expect.any(Object) }));
      }
    });

    it('returns namespaces, and accepts explain, on calls without the mark', async () => {
      const hits = await topHits({
        top: { top_hits: { size: 10, docvalue_fields: ['name*'], explain: true } },
      });
      expect(hits.map(({ _source }) => _source?.namespaces)).toEqual(
        expect.arrayContaining([['default', 'private']])
      );
      expect(hits.map(({ fields }) => fields?.namespaces)).toEqual(
        expect.arrayContaining([['default', 'private']])
      );
    });

    it.each([
      ['a sort on namespaces', { sort: ['namespaces'] }, 'Invalid attribute path: namespaces'],
      ['a wildcard sort', { sort: ['name*'] }, 'Invalid attribute path: name*'],
      [
        'explicit docvalue_fields',
        { docvalue_fields: ['namespaces'] },
        'Invalid attribute path: namespaces',
      ],
      [
        'explicit stored_fields',
        { stored_fields: ['namespaces'] },
        'Invalid attribute path: namespaces',
      ],
      ['explain', { explain: true }, 'explain is not supported'],
      ['explain as a string', { explain: 'true' }, 'explain is not supported'],
      [
        'highlight',
        { highlight: { fields: { [`${TYPE}.title`]: {} } } },
        'highlight is not supported',
      ],
    ])('refuses %s', async (_, options, message) => {
      const result = find({ aggs: { top: { top_hits: options } } as Aggs }, MARK);
      await expect(result).rejects.toMatchObject({ output: { statusCode: 400 } });
      await expect(result).rejects.toThrow(message);
    });

    it('keeps accepting highlight on calls without the mark', async () => {
      const hits = await topHits({
        top: { top_hits: { size: 10, highlight: { fields: { [`${TYPE}.title`]: {} } } } },
      });
      expect(hits).toHaveLength(2);
    });

    it('keeps the payload of nested hits, and hides namespaces again back at the root', async () => {
      const { aggregations } = await find<{
        refs: { top: TopHits; back: { top: TopHits } };
      }>(
        {
          aggs: nested({
            top: { top_hits: { size: 10 } },
            back: { reverse_nested: {}, aggs: { top: { top_hits: { size: 10 } } } },
          }),
        },
        MARK
      );
      expect(aggregations!.refs.top.hits.hits.map(({ _source }) => _source)).toEqual(
        expect.arrayContaining([{ type: 'ref', id: 'shared-ref', name: 'ref_1' }])
      );
      const rootHits = aggregations!.refs.back.top.hits.hits;
      expect(rootHits).toHaveLength(2);
      for (const { _source } of rootHits) {
        expect(_source).not.toHaveProperty('namespaces');
      }
    });
  });

  describe('terms on namespaces', () => {
    it('returns buckets only for spaces the caller may search', async () => {
      expect(await bucketKeys(spacesTerms(), MARK)).toEqual(['default']);
      expect(await bucketKeys(spacesTerms(), MARK, { namespaces: ['*'] })).toEqual([
        'default',
        'space-a',
      ]);
      expect(await bucketKeys(spacesTerms())).toEqual(['default', 'private']);
    });

    it('keeps only the authorized spaces of a caller include', async () => {
      expect(
        await bucketKeys(spacesTerms(['private', 'space-a']), MARK, { namespaces: ['*'] })
      ).toEqual(['space-a']);
    });

    it('returns no buckets when no included space is authorized', async () => {
      expect(await bucketKeys(spacesTerms(['private']), MARK)).toEqual([]);

      const { aggregations } = await find<{ refs: { back: { spaces: Buckets } } }>(
        { aggs: backAtRoot(spacesTerms(['private'])) },
        MARK
      );
      expect(aggregations!.refs.back.spaces.buckets).toEqual([]);

      const withMax = await find<{ spaces: Buckets; most: { value: number | null } }>(
        {
          aggs: {
            ...spacesTerms(['private']),
            most: { max_bucket: { buckets_path: 'spaces>_count' } },
          },
        },
        MARK
      );
      expect(withMax.aggregations!.spaces.buckets).toEqual([]);
      expect(withMax.aggregations!.most.value).toBeNull();
    });

    it.each([
      ['a cardinality', { a: { cardinality: { field: 'namespaces' } } }],
      [
        'a multi_terms',
        { a: { multi_terms: { terms: [{ field: 'type' }, { field: 'namespaces' }] } } },
      ],
      [
        'a composite source',
        { a: { composite: { sources: [{ s: { terms: { field: 'namespaces' } } }] } } },
      ],
      ['a regex include', { a: { terms: { field: 'namespaces', include: 'pri.*' } } }],
      ['a regex exclude', { a: { terms: { field: 'namespaces', exclude: 'de.*' } } }],
      [
        'a cardinality back at the root',
        backAtRoot({ a: { cardinality: { field: 'namespaces' } } }),
      ],
    ])('refuses %s, which calls without the mark accept', async (_, aggs) => {
      await expect(find({ aggs: aggs as Aggs }, MARK)).rejects.toMatchObject({
        output: { statusCode: 400 },
      });
      await expect(find({ aggs: aggs as Aggs })).resolves.toEqual(
        expect.objectContaining({ aggregations: expect.any(Object) })
      );
    });
  });

  it('refuses a top_hits highlight over HTTP', async () => {
    const aggs = JSON.stringify({ top: { top_hits: { highlight: { fields: { '*': {} } } } } });
    const response = await request
      .get(root, `/api/saved_objects/_find?type=${TYPE}&aggs=${encodeURIComponent(aggs)}`)
      .expect(400);
    expect(response.body.message).toContain('highlight is not supported');
  });
});
