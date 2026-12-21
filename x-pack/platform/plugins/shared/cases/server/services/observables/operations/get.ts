/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as delay } from 'node:timers/promises';
import Boom from '@hapi/boom';
import { isEqual } from 'lodash';
import type { estypes } from '@elastic/elasticsearch';
import type { SavedObject, SavedObjectsRawDoc, SavedObjectsRawDocSource } from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import {
  CASE_OBSERVABLE_SAVED_OBJECT,
  CASE_SAVED_OBJECT,
  MAX_DOCS_PER_PAGE,
  MAX_OBSERVABLE_VALUE_LENGTH,
} from '../../../../common/constants';
import type { Observable } from '../../../../common/types/domain';
import type { ObservablePersistedAttributes } from '../../../common/types/observable';
import type {
  CasesHoldingKeys,
  CaseWithFieldObservables,
  FindCasesByKeysArgs,
  FindObservablesPageArgs,
  GetObservablesPreviewsOptions,
  ObservableKey,
  ObservableServiceContext,
  ObservableSortField,
  ObservableSortValues,
  ObservablesPageItem,
  ObservablesPreview,
} from '../types';
import type { CaseIdsAggregations, CaseIdsBucket, PreviewAggregations } from '../utils';
import {
  assertSizeInRange,
  buildCaseIdsAggregations,
  buildPreviewAggregations,
  buildSort,
  caseObservablesQuery,
  compareIds,
  compareSortValues,
  getPreviewSize,
  getTotal,
  isSortValues,
  keysQuery,
  keysScopeQuery,
  logged,
  OBSERVABLE_KEY_FIELDS,
  observableField,
  OBSERVABLE_VALUE_SUBSTRING_FIELD,
  OLDEST_FIRST,
  ownersFilter,
  sortValueFilters,
  throwOnErrors,
  toObservable,
  valueContainsQuery,
} from '../utils';

/** Hits one search reads when it walks every match. */
const SCAN_PAGE_SIZE = 5_000;
/** Searches a wait for new objects makes, 200 ms apart, which covers about three index refreshes. */
const SEARCHABLE_CHECKS = 15;
const SEARCHABLE_CHECK_INTERVAL_MS = 200;

/** Reads `cases-observables` objects. Searches run in the request's space. */
export class ObservableGetter {
  constructor(private readonly context: ObservableServiceContext) {}

  /** Gets observables by id, keeping only the ones that belong to the case. */
  public async getForCase(
    caseId: string,
    ids: string[]
  ): Promise<{
    found: Array<SavedObject<ObservablePersistedAttributes>>;
    missingIds: string[];
  }> {
    if (ids.length === 0) {
      return { found: [], missingIds: [] };
    }

    return logged(this.context.log, `get ${ids.length} observables of case ${caseId}`, async () => {
      const { saved_objects: savedObjects } =
        await this.context.unsecuredSavedObjectsClient.bulkGet<ObservablePersistedAttributes>(
          ids.map((id) => ({ id, type: CASE_OBSERVABLE_SAVED_OBJECT }))
        );

      throwOnErrors('get', savedObjects, 404);

      const found = savedObjects.filter(
        (savedObject): savedObject is SavedObject<ObservablePersistedAttributes> =>
          !isSavedObjectErrorResult(savedObject) &&
          savedObject.references.some(({ type, id }) => type === CASE_SAVED_OBJECT && id === caseId)
      );
      const foundIds = new Set(found.map(({ id }) => id));

      return { found, missingIds: ids.filter((id) => !foundIds.has(id)) };
    });
  }

  /** Counts the case's objects, not the observables in its `observables` field. */
  public async countForCase(caseId: string): Promise<number> {
    return logged(this.context.log, `count the observables of case ${caseId}`, async () => {
      const response = await this.search({
        size: 0,
        track_total_hits: true,
        query: caseObservablesQuery([caseId]),
      });

      return getTotal(response.hits.total);
    });
  }

  /**
   * Waits until a search returns every object of `ids`, checking every 200 ms for about 3 seconds,
   * and returns whether it did.
   */
  public async waitUntilSearchable(ids: string[]): Promise<boolean> {
    if (ids.length === 0) {
      return true;
    }

    const rawIds = ids.map((id) =>
      this.context.savedObjectsSerializer.generateRawId(
        this.context.namespace,
        CASE_OBSERVABLE_SAVED_OBJECT,
        id
      )
    );

    return logged(
      this.context.log,
      `wait until ${ids.length} observables are searchable`,
      async () => {
        for (let check = 1; check <= SEARCHABLE_CHECKS; check++) {
          if (check > 1) {
            await delay(SEARCHABLE_CHECK_INTERVAL_MS);
          }

          const response = await this.search({
            size: 0,
            track_total_hits: true,
            query: { ids: { values: rawIds } },
          });
          if (getTotal(response.hits.total) === rawIds.length) {
            return true;
          }
        }

        return false;
      }
    );
  }

  /** The ids of up to `size` objects of the cases in the request's space, in no particular order. */
  public async findIdsForCases(caseIds: string[], size: number): Promise<string[]> {
    if (caseIds.length === 0) {
      return [];
    }

    return logged(
      this.context.log,
      `find the ids of up to ${size} observables of ${caseIds.length} cases`,
      async () => {
        const { saved_objects: observables } =
          await this.context.unsecuredSavedObjectsClient.find<ObservablePersistedAttributes>({
            type: CASE_OBSERVABLE_SAVED_OBJECT,
            hasReference: caseIds.map((id) => ({ type: CASE_SAVED_OBJECT, id })),
            hasReferenceOperator: 'OR',
            perPage: size,
            fields: ['type_key'],
          });

        return observables.map(({ id }) => id);
      }
    );
  }

  /**
   * The observables of a case with any of the type keys and values, oldest first. A repeat of a
   * key added at the same moment can come back once instead of twice.
   */
  public async findExisting(caseId: string, keys: ObservableKey[]): Promise<Observable[]> {
    if (keys.length === 0) {
      return [];
    }

    return logged(
      this.context.log,
      `find observables of case ${caseId} matching ${keys.length} type keys and values`,
      async () => {
        const query = caseObservablesQuery([caseId], [keysQuery(keys)]);
        const existing: Observable[] = [];
        let searchAfter: estypes.SortResults | undefined;

        do {
          const response = await this.search({
            size: SCAN_PAGE_SIZE,
            sort: OLDEST_FIRST,
            ...(searchAfter != null && { search_after: searchAfter }),
            query,
          });

          const { hits } = response.hits;
          existing.push(...hits.map((hit) => this.toObservableFromRaw(hit)));
          searchAfter = hits.length === SCAN_PAGE_SIZE ? hits[hits.length - 1].sort : undefined;
        } while (searchAfter != null);

        return existing;
      }
    );
  }

  /**
   * One page of a case's observables, paged with `search_after`. `perPage` must be from 1 to
   * `MAX_DOCS_PER_PAGE`, the index's `max_result_window`.
   */
  public async findPage({
    caseId,
    perPage,
    searchAfter,
    afterTieId,
    sortField,
    sortOrder,
    typeKeys,
    search,
    keys,
  }: FindObservablesPageArgs): Promise<{ items: ObservablesPageItem[]; total: number }> {
    assertSizeInRange('perPage', perPage, { min: 1, max: MAX_DOCS_PER_PAGE });

    if (keys?.length === 0) {
      return { items: [], total: 0 };
    }

    return logged(
      this.context.log,
      `find a page of the observables of case ${caseId}`,
      async () => {
        const filters: estypes.QueryDslQueryContainer[] = [];

        if (typeKeys != null && typeKeys.length > 0) {
          filters.push({ terms: { [observableField('type_key')]: typeKeys } });
        }

        if (search != null && search.length > 0) {
          filters.push(valueContainsQuery(OBSERVABLE_VALUE_SUBSTRING_FIELD, search));
        }

        if (keys != null) {
          // One clause per type key holding its values as a set: 10,000 keys stay far under
          // Elasticsearch's clause and terms limits while the number of observable types is capped.
          filters.push(keysQuery(keys));
        }

        const query = caseObservablesQuery([caseId], filters);
        const requestSize = Math.min(perPage + 1, MAX_DOCS_PER_PAGE);
        const response = await this.search({
          size: requestSize,
          track_total_hits: true,
          sort: buildSort(sortField, sortOrder),
          ...(searchAfter != null && { search_after: searchAfter }),
          query,
        });

        const total = getTotal(response.hits.total);
        const hits = response.hits.hits;
        const items = hits
          .map((hit) => {
            if (!isSortValues(hit.sort, sortField)) {
              throw Boom.internal(
                `Unexpected sort values of a cases-observables object: ${hit.sort}`
              );
            }
            return { observable: this.toObservableFromRaw(hit), sort: hit.sort };
          })
          .sort(
            (a, b) =>
              compareSortValues(a.sort, b.sort, sortOrder) ||
              compareIds(a.observable.id, b.observable.id)
          );
        const prefix =
          afterTieId != null && searchAfter != null
            ? await this.findTiedItems(query, sortField, searchAfter, perPage, afterTieId)
            : [];
        const needed = perPage - prefix.length;
        if (needed === 0) {
          return { items: prefix, total };
        }

        // ES may have returned an arbitrary subset of the last tie. Replace it before exposing
        // any of its IDs as a cursor; an unseen smaller ID could otherwise be skipped forever.
        const last = items.at(-1);
        if (
          last &&
          total > hits.length &&
          hits.length === requestSize &&
          isEqual(items[needed - 1]?.sort, last.sort)
        ) {
          const firstTied = items.findIndex((item) => isEqual(item.sort, last.sort));
          const tied = await this.findTiedItems(query, sortField, last.sort, needed - firstTied);
          return { items: [...prefix, ...items.slice(0, firstTied), ...tied], total };
        }
        return { items: [...prefix, ...items.slice(0, needed)], total };
      }
    );
  }

  /**
   * The oldest `size` objects of a case in one search, with how many the case holds. `size` must
   * be from 1 to `MAX_DOCS_PER_PAGE`, the index's `max_result_window`. Only objects of `typeKeys`
   * match when it is given and not empty.
   */
  public async findOldestForCase({
    caseId,
    size,
    typeKeys,
    keys,
  }: {
    caseId: string;
    size: number;
    typeKeys?: string[];
    /** Only the objects holding one of these type keys and values exactly, so none when empty. */
    keys?: ObservableKey[];
  }): Promise<{ observables: Observable[]; total: number }> {
    assertSizeInRange('size', size, { min: 1, max: MAX_DOCS_PER_PAGE });

    if (keys?.length === 0) {
      return { observables: [], total: 0 };
    }

    return logged(
      this.context.log,
      `get the oldest ${size} observables of case ${caseId}`,
      async () => {
        const filters: estypes.QueryDslQueryContainer[] = [];

        if (typeKeys != null && typeKeys.length > 0) {
          filters.push({ terms: { [observableField('type_key')]: typeKeys } });
        }

        if (keys != null) {
          filters.push(keysQuery(keys));
        }

        const response = await this.search({
          size,
          track_total_hits: true,
          sort: OLDEST_FIRST,
          query: caseObservablesQuery([caseId], filters),
        });

        return {
          observables: response.hits.hits.map((hit) => this.toObservableFromRaw(hit)),
          total: getTotal(response.hits.total),
        };
      }
    );
  }

  /** ES|QL can page by the real `_id`, including for imported objects with no sortable ID attribute. */
  private async findTiedItems(
    query: estypes.QueryDslQueryContainer,
    sortField: ObservableSortField,
    values: ObservableSortValues,
    size: number,
    afterId?: string
  ): Promise<ObservablesPageItem[]> {
    const filter = [query, ...sortValueFilters(sortField, values)];
    const after =
      afterId != null
        ? this.context.savedObjectsSerializer.generateRawId(
            this.context.namespace,
            CASE_OBSERVABLE_SAVED_OBJECT,
            afterId
          )
        : '';
    const { esql } = await import('@elastic/esql');
    const rows = await this.context.unsecuredSavedObjectsClient.esql({
      type: CASE_OBSERVABLE_SAVED_OBJECT,
      namespaces: [this.context.namespace],
      metadata: ['_id'],
      filter: { bool: { filter } },
      allow_partial_results: false,
      pipeline: esql`WHERE _id > ${{ after }} | SORT _id ASC | LIMIT ${{ size }} | KEEP _id`,
    });
    const ids = rows.values.map(([id]) => {
      if (typeof id !== 'string') throw Boom.internal('Expected an observable saved-object ID');
      return id;
    });
    if (ids.length === 0) return [];

    const page = await this.search({
      query: { bool: { filter: [...filter, { ids: { values: ids } }] } },
      size: ids.length,
    });
    if (page.hits.hits.length !== ids.length) {
      throw Boom.conflict('The observables changed while loading this page. Retry the request.');
    }
    return page.hits.hits
      .map((hit) => ({ observable: this.toObservableFromRaw(hit), sort: values }))
      .sort((a, b) => compareIds(a.observable.id, b.observable.id));
  }

  /**
   * The ids of up to `size` cases in the request's space holding an object whose value contains
   * `search`, ignoring case, the cases holding the most matches first. Only objects of `owners`
   * match when it is given, so none do when it is empty.
   */
  public async findCaseIdsByValue({
    search,
    owners,
    size,
  }: {
    search: string;
    owners?: string[];
    size: number;
  }): Promise<string[]> {
    if (
      search.length === 0 ||
      search.length > MAX_OBSERVABLE_VALUE_LENGTH ||
      owners?.length === 0
    ) {
      return [];
    }

    return logged(
      this.context.log,
      `find up to ${size} cases by part of an observable value`,
      async () => {
        const response = await this.search<CaseIdsAggregations>({
          size: 0,
          query: {
            bool: {
              filter: [
                valueContainsQuery(OBSERVABLE_VALUE_SUBSTRING_FIELD, search),
                ...ownersFilter(owners),
              ],
            },
          },
          aggs: buildCaseIdsAggregations({ size }),
        });

        return (response.aggregations?.refs.cases.caseIds.buckets ?? []).map(({ key }) => key);
      }
    );
  }

  /**
   * The type key and value of every object of a case, oldest first, reading only those two fields.
   * A case holds at most about 10,000.
   */
  public async getKeysForCase(caseId: string): Promise<ObservableKey[]> {
    return logged(this.context.log, `get the observable keys of case ${caseId}`, async () => {
      const keys: ObservableKey[] = [];
      let searchAfter: estypes.SortResults | undefined;

      do {
        const response = await this.search({
          size: SCAN_PAGE_SIZE,
          sort: OLDEST_FIRST,
          // Without `type` in `_source` a hit is not a raw saved object, so the search returns it
          // as stored instead of migrating its partial attributes.
          _source: [OBSERVABLE_KEY_FIELDS.typeKey, OBSERVABLE_KEY_FIELDS.value],
          ...(searchAfter != null && { search_after: searchAfter }),
          query: caseObservablesQuery([caseId]),
        });

        const { hits } = response.hits;
        for (const { _source: source } of hits) {
          const attributes: Partial<ObservablePersistedAttributes> | undefined =
            source?.[CASE_OBSERVABLE_SAVED_OBJECT];

          if (attributes?.type_key != null && attributes.value != null) {
            keys.push({ typeKey: attributes.type_key, value: attributes.value });
          }
        }

        searchAfter = hits.length === SCAN_PAGE_SIZE ? hits[hits.length - 1].sort : undefined;
      } while (searchAfter != null);

      return keys;
    });
  }

  /**
   * The cases other than the excluded case holding any of the keys as objects. Keeps up to `size`
   * cases: those holding the most, then those whose newest match is newest, so that with one key the
   * cut keeps the latest cases, not the lowest ids.
   */
  public async findCasesByKeys({
    keys,
    owners,
    excludeCaseId,
    size,
  }: FindCasesByKeysArgs): Promise<CasesHoldingKeys> {
    if (keys.length === 0 || owners?.length === 0) {
      return { caseIds: [], capped: false };
    }

    return logged(
      this.context.log,
      `find up to ${size} cases holding any of ${keys.length} observables`,
      async () => {
        const response = await this.search<CaseIdsAggregations>({
          size: 0,
          query: keysScopeQuery({ keys, owners, excludeCaseId }),
          aggs: buildCaseIdsAggregations(
            { size, order: [{ _count: 'desc' }, { 'reverse>newest': 'desc' }] },
            {
              reverse: {
                reverse_nested: {},
                aggs: { newest: { max: { field: observableField('created_at') } } },
              },
            }
          ),
        });

        const buckets = response.aggregations?.refs.cases.caseIds;

        return {
          caseIds: (buckets?.buckets ?? []).map(({ key }: CaseIdsBucket) => key),
          capped: (buckets?.sum_other_doc_count ?? 0) > 0,
        };
      }
    );
  }

  /**
   * For each of the cases, how many of its objects hold any of the keys and the oldest `size` of
   * them, in one search. `size` must not exceed the index's `max_inner_result_window` (100 by
   * default). Cases without a match are left out.
   */
  public async getMatchesForCases({
    caseIds,
    keys,
    size,
  }: {
    caseIds: string[];
    keys: ObservableKey[];
    size: number;
  }): Promise<Map<string, ObservablesPreview>> {
    const uniqueCaseIds = [...new Set(caseIds)];

    if (uniqueCaseIds.length === 0 || keys.length === 0) {
      return new Map();
    }

    return logged(
      this.context.log,
      `get the observables of ${uniqueCaseIds.length} cases matching ${keys.length} observables`,
      () => this.searchPreviews(uniqueCaseIds, size, [keysQuery(keys)])
    );
  }

  /**
   * For each case, how many objects it holds and enough of its oldest to fill its response to 50
   * observables after the ones in its field, in one search for every case. The search reads as many
   * as the case with the most room needs, and none when every field is full. Cases without objects
   * are left out.
   */
  public async getPreviews(
    cases: CaseWithFieldObservables[],
    { ignoreErrors = false }: GetObservablesPreviewsOptions = {}
  ): Promise<Map<string, ObservablesPreview>> {
    const uniqueCaseIds = [...new Set(cases.map(({ id }) => id))];

    if (uniqueCaseIds.length === 0) {
      return new Map();
    }

    const search = logged(
      this.context.log,
      `get the observables previews of ${uniqueCaseIds.length} cases`,
      () => this.searchPreviews(uniqueCaseIds, getPreviewSize(cases))
    );

    return ignoreErrors ? search.catch(() => new Map<string, ObservablesPreview>()) : search;
  }

  /**
   * For each of the cases holding objects that match every one of `filters`, how many do and the
   * oldest `size` of them, in one search. `size` must not exceed the index's
   * `max_inner_result_window` (100 by default).
   */
  private async searchPreviews(
    caseIds: string[],
    size: number,
    filters: estypes.QueryDslQueryContainer[] = []
  ): Promise<Map<string, ObservablesPreview>> {
    const response = await this.search<PreviewAggregations>({
      size: 0,
      query: caseObservablesQuery(caseIds, filters),
      aggs: buildPreviewAggregations(caseIds, size),
    });

    return new Map(
      (response.aggregations?.refs.cases.caseIds.buckets ?? []).map(
        ({ key, reverse }): [string, ObservablesPreview] => [
          key,
          {
            count: reverse.doc_count,
            oldest: (reverse.oldest?.hits.hits ?? []).map((hit) => this.toObservableFromRaw(hit)),
          },
        ]
      )
    );
  }

  /** Searches `cases-observables` objects in the request's space. */
  private async search<Aggregations = unknown>(
    request: Omit<estypes.SearchRequest, 'index'>
  ): Promise<estypes.SearchResponse<SavedObjectsRawDocSource, Aggregations>> {
    return this.context.unsecuredSavedObjectsClient.search<SavedObjectsRawDocSource, Aggregations>({
      type: CASE_OBSERVABLE_SAVED_OBJECT,
      namespaces: [this.context.namespace],
      ...request,
    });
  }

  /** Converts a search hit to an observable; the hit must include its `_source`. */
  private toObservableFromRaw(
    hit: estypes.SearchHit<SavedObjectsRawDocSource> | SavedObjectsRawDoc
  ): Observable {
    return toObservable(
      this.context.savedObjectsSerializer.rawToSavedObject<ObservablePersistedAttributes>(
        hit as SavedObjectsRawDoc
      )
    );
  }
}
