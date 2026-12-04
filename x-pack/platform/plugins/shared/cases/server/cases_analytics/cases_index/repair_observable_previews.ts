/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors as esErrors } from '@elastic/elasticsearch';
import { isEqual } from 'lodash';
import type { ElasticsearchClient } from '@kbn/core/server';
import { CASE_SAVED_OBJECT, MAX_OBSERVABLES_PER_CASE } from '../../../common/constants';
import type { Owner } from '../../../common/constants/types';
import type { ObservableKey } from '../../services/observables/types';
import { mergeObservableValues, type CaseIdsAggregations } from '../../services/observables/utils';
import { assertComplete, observableScopeFilters, readStandaloneKeys } from './observable_previews';

const PAGE_SIZE = 25;

interface RepairOptions {
  esClient: ElasticsearchClient;
  sourceIndex: string;
  destIndex: string;
  owner: Owner;
  spaceId: string;
  after?: string;
  signal: AbortSignal;
}

interface LegacyObservable {
  type: string;
  value: string;
  label: string | null;
}

interface Destination {
  owner: string;
  space_ids: string[];
  observable_case_id?: string;
  observables: LegacyObservable[];
}

interface Parent {
  namespaces: string[];
  cases: { owner: string; observables?: Array<ObservableKey & { label?: string | null }> };
}

const searchOptions = { size: 0, allow_partial_search_results: false, track_total_hits: false };

const getCandidates = async (options: RepairOptions) => {
  const { esClient, sourceIndex, destIndex, spaceId, owner, after, signal } = options;
  const [marked, children] = await Promise.all([
    esClient.search(
      {
        ...searchOptions,
        index: destIndex,
        size: PAGE_SIZE + 1,
        _source: false,
        query: {
          bool: {
            filter: [
              { term: { owner } },
              { term: { space_ids: spaceId } },
              { exists: { field: 'observable_case_id' } },
            ],
          },
        },
        sort: [{ observable_case_id: { order: 'asc', unmapped_type: 'keyword' } }],
        ...(after !== undefined && { search_after: [after] }),
      },
      { signal }
    ),
    esClient.search<never, CaseIdsAggregations>(
      {
        ...searchOptions,
        index: sourceIndex,
        query: { bool: { filter: observableScopeFilters(options) } },
        aggs: {
          refs: {
            nested: { path: 'references' },
            aggs: {
              cases: {
                filter: {
                  bool: {
                    filter: [
                      { term: { 'references.type': CASE_SAVED_OBJECT } },
                      ...(after !== undefined
                        ? [{ range: { 'references.id': { gt: after } } }]
                        : []),
                    ],
                  },
                },
                aggs: {
                  caseIds: {
                    terms: { field: 'references.id', order: { _key: 'asc' }, size: PAGE_SIZE + 1 },
                  },
                },
              },
            },
          },
        },
      },
      { signal }
    ),
  ]);
  assertComplete('observable repair search', marked);
  assertComplete('observable repair search', children);
  if (!children.aggregations) throw new Error('Missing observable repair candidate aggregation');
  const ids = new Set(children.aggregations.refs.cases.caseIds.buckets.map(({ key }) => key));
  for (const { sort } of marked.hits.hits) {
    if (typeof sort?.[0] !== 'string') throw new Error('Missing observable repair marker');
    ids.add(sort[0]);
  }
  // Both streams use ES keyword (UTF-8 byte) order. Advance only through their merged prefix.
  return [...ids].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
};

const readExisting = async <T>(
  { esClient, signal }: RepairOptions,
  index: string,
  ids: string[],
  fields: string[]
) => {
  const { docs } = await esClient.mget<T>({ index, ids, _source: fields }, { signal });
  if (docs.length !== ids.length) throw new Error('Incomplete observable repair lookup');
  return docs.flatMap((doc) => {
    if ('error' in doc) throw new Error(`Failed observable repair lookup: ${doc.error.type}`);
    if (!doc.found) return [];
    if (!doc._source) throw new Error('Missing observable repair source');
    return [{ ...doc, _source: doc._source }];
  });
};

/** Repairs one page of published v1 previews without requiring a parent timestamp change. */
export const repairObservablePreviews = async (
  options: RepairOptions
): Promise<string | undefined> => {
  const { esClient, sourceIndex, destIndex, owner, spaceId, signal } = options;
  signal.throwIfAborted();
  const candidates = await getCandidates(options);
  if (!candidates.length) return;
  const ids = candidates.slice(0, PAGE_SIZE);
  const after = candidates.length > PAGE_SIZE ? ids[ids.length - 1] : undefined;

  // Candidate discovery reads only IDs. Fence the repair against this destination revision
  // *before* reading any parent or child values used for publication.
  const existing = await readExisting<Destination>(
    options,
    destIndex,
    ids.map((id) => `${CASE_SAVED_OBJECT}:${id}`),
    ['owner', 'space_ids', 'observable_case_id', 'observables']
  );
  const inSpace = (spaces?: string[]) => spaces?.length === 1 && spaces[0] === spaceId;
  const mirrors = new Map(
    existing
      .filter(({ _source }) => _source.owner === owner && inSpace(_source.space_ids))
      .map((doc) => [doc._id, doc])
  );
  if (!mirrors.size) return after;

  const parents = await readExisting<Parent>(
    options,
    sourceIndex,
    [...mirrors.keys()],
    [
      'namespaces',
      'cases.owner',
      'cases.observables.typeKey',
      'cases.observables.value',
      'cases.observables.label',
    ]
  );
  const cases = parents
    .filter(({ _source }) => _source.cases?.owner === owner && inSpace(_source.namespaces))
    .map(({ _id, _source }) => ({
      rawId: _id,
      id: _id.slice(CASE_SAVED_OBJECT.length + 1),
      embedded: (_source.cases.observables ?? []).map(({ typeKey: type, value, label }) => ({
        type,
        value,
        label: label ?? null,
      })),
    }));
  const withRoom = cases.filter(({ embedded }) => embedded.length < MAX_OBSERVABLES_PER_CASE);
  const oldest = await readStandaloneKeys(
    options,
    withRoom.map(({ id }) => id),
    withRoom.reduce(
      (size, { embedded }) => Math.max(size, MAX_OBSERVABLES_PER_CASE - embedded.length),
      0
    )
  );
  const operations = cases.flatMap(({ id, rawId, embedded }) => {
    const mirror = mirrors.get(rawId);
    if (!mirror || mirror._seq_no == null || mirror._primary_term == null)
      throw new Error('Missing observable repair revision');
    const standalone = (oldest.get(id) ?? []).map(({ typeKey: type, value }) => ({
      type,
      value,
      label: null,
    }));
    const observables = mergeObservableValues(embedded, standalone);
    const marker = observables.length > embedded.length ? id : undefined;
    if (
      marker === mirror._source.observable_case_id &&
      isEqual(observables, mirror._source.observables)
    )
      return [];
    return [
      { update: { _id: rawId, if_seq_no: mirror._seq_no, if_primary_term: mirror._primary_term } },
      marker !== undefined
        ? { doc: { observables, observable_case_id: marker } }
        : {
            script: {
              source:
                "ctx._source.observables = params.observables; ctx._source.remove('observable_case_id');",
              params: { observables },
            },
          },
    ];
  });
  if (operations.length) {
    signal.throwIfAborted();
    const result = await esClient.bulk({ index: destIndex, operations }, { signal, meta: true });
    const { items } = result.body;
    if (items.length * 2 !== operations.length)
      throw new Error('Incomplete observable repair bulk response');
    for (const { update } of items) {
      if (!update) throw new Error('Missing observable repair update');
      if (update.status >= 300 && ![404, 409].includes(update.status)) {
        throw new esErrors.ResponseError({
          ...result,
          statusCode: update.status,
          body: { error: update.error, status: update.status },
        });
      }
    }
  }
  return after;
};
