/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  FeatureUpsert,
  KnowledgeIndicatorVisualization,
  StreamQuery,
} from '@kbn/significant-events-schema';
import { computeFeatureUuid } from '@kbn/significant-events-schema';
import { computeRuleId } from '../helpers/compute_rule_id';
import {
  fromStoredFeature,
  fromStoredQuery,
  fromStoredVisualization,
  toStoredFeature,
  toStoredQuery,
  toStoredVisualization,
  toTombstone,
} from './serializers';

const SPACE = 'marketing';
const SOURCE_ID = 'logs.test';

function makeQuery(overrides: Partial<StreamQuery> = {}): StreamQuery {
  return {
    id: 'q-1',
    title: 'Test query',
    description: 'desc',
    type: 'match',
    esql: { query: 'FROM logs-* | WHERE x == 1' },
    ...overrides,
  };
}

function makeFeature(overrides: Partial<FeatureUpsert> = {}): FeatureUpsert {
  return {
    id: 'Svc-Checkout',
    type: 'entity',
    subtype: 'service',
    description: 'Checkout service',
    properties: { name: 'checkout' },
    confidence: 80,
    ...overrides,
  };
}

const storeQuery = (query: StreamQuery & { rule_backed?: boolean; rule_id?: string }) =>
  toStoredQuery({ space: SPACE, sourceId: SOURCE_ID, query, includeEmbedding: false });

describe('toStoredQuery', () => {
  it('normalizes feature ids so they match the stored feature slug', () => {
    const stored = storeQuery(makeQuery({ features: [{ id: ' Svc-F ' }] }));

    expect(stored.query.features).toEqual([{ id: 'svc-f' }]);
  });

  it('leaves an already-normalized feature id unchanged', () => {
    const stored = storeQuery(makeQuery({ features: [{ id: 'svc-a' }] }));

    expect(stored.query.features).toEqual([{ id: 'svc-a' }]);
  });

  it('leaves a query with no features as undefined', () => {
    const stored = storeQuery(makeQuery());

    expect(stored.query.features).toBeUndefined();
  });

  it('keys the revision by source id', () => {
    const stored = storeQuery(makeQuery());

    expect(stored['source.id']).toBe(SOURCE_ID);
    expect(stored).not.toHaveProperty('stream.name');
  });

  it('derives the rule id from the space, source, query id and esql', () => {
    const query = makeQuery();
    const stored = storeQuery(query);

    expect(stored.query.rule_id).toBe(computeRuleId(SPACE, SOURCE_ID, query.id, query.esql.query));
  });

  it('keeps a stored rule id instead of recomputing it', () => {
    const stored = storeQuery({ ...makeQuery(), rule_id: 'existing-rule' });

    expect(stored.query.rule_id).toBe('existing-rule');
  });

  it('round-trips the source id onto the query link', () => {
    expect(fromStoredQuery(storeQuery(makeQuery())).source_id).toBe(SOURCE_ID);
  });

  it('round-trips category through storage', () => {
    const stored = storeQuery(makeQuery({ category: 'resource_health' }));

    expect(stored.query.category).toBe('resource_health');
    expect(fromStoredQuery(stored).query.category).toBe('resource_health');
  });

  it('reads legacy stored queries without category', () => {
    expect(fromStoredQuery(storeQuery(makeQuery())).query.category).toBeUndefined();
  });
});

describe('toStoredVisualization', () => {
  const visualization: KnowledgeIndicatorVisualization = {
    id: 'v-1',
    title: 'Checkout errors over time',
    description: 'Error lines per minute for the checkout service',
    esql: { query: 'FROM logs-* | STATS errors = COUNT(*) BY minute = BUCKET(@timestamp, 1m)' },
    chart_type: 'line',
    x: 'minute',
    y: ['errors'],
    features: [{ id: 'Svc-Checkout', run_id: 'run-1' }],
  };

  it('round-trips a visualization with its source, normalizing feature ids to slugs', () => {
    const link = fromStoredVisualization(
      toStoredVisualization({ sourceId: SOURCE_ID, visualization, includeEmbedding: false })
    );

    expect(link.source_id).toBe(SOURCE_ID);
    expect(link.visualization).toEqual({
      ...visualization,
      features: [{ id: 'svc-checkout', run_id: 'run-1' }],
    });
  });
});

describe('toStoredFeature', () => {
  it('keys the revision by source id and derives the uuid from (source id, slug)', () => {
    const stored = toStoredFeature({
      sourceId: SOURCE_ID,
      feature: makeFeature(),
      includeEmbedding: false,
    });

    expect(stored['source.id']).toBe(SOURCE_ID);
    expect(stored.feature.slug).toBe('svc-checkout');
    expect(stored.id).toBe(computeFeatureUuid({ id: 'svc-checkout', source_id: SOURCE_ID }));
    expect(stored).not.toHaveProperty('stream.name');
  });

  it('keeps the source out of the search embedding', () => {
    const stored = toStoredFeature({
      sourceId: SOURCE_ID,
      feature: makeFeature(),
      includeEmbedding: true,
    });

    expect(stored.search_embedding).not.toContain(`Source: ${SOURCE_ID}`);
  });

  it('round-trips the source id onto the feature', () => {
    const stored = toStoredFeature({
      sourceId: SOURCE_ID,
      feature: makeFeature(),
      includeEmbedding: false,
    });

    expect(fromStoredFeature(stored).source_id).toBe(SOURCE_ID);
  });
});

describe('revision_id', () => {
  it('is derived from the identity fields on every revision document', () => {
    const feature = toStoredFeature({
      sourceId: SOURCE_ID,
      feature: makeFeature(),
      includeEmbedding: false,
    });
    const query = storeQuery(makeQuery());
    const tombstone = toTombstone(SOURCE_ID, { id: 'q-1', type: 'query' });

    expect(feature.revision_id).toBe(`${feature.id}:${feature['@timestamp']}`);
    expect(query.revision_id).toBe(`q-1:${query['@timestamp']}`);
    expect(tombstone.revision_id).toBe(`q-1:${tombstone['@timestamp']}`);
  });
});
