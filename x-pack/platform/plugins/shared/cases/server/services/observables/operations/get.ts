/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { isEqual } from 'lodash';
import type { estypes } from '@elastic/elasticsearch';
import type { SavedObject, SavedObjectsRawDoc, SavedObjectsRawDocSource } from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import {
  CASE_OBSERVABLE_SAVED_OBJECT,
  CASE_SAVED_OBJECT,
  MAX_DOCS_PER_PAGE,
  MAX_STORED_OBSERVABLES_PER_CASE,
} from '../../../../common/constants';
import type { Observable } from '../../../../common/types/domain';
import type { ObservablePersistedAttributes } from '../../../common/types/observable';
import type {
  CaseWithFieldObservables,
  FindObservablesPageArgs,
  GetObservablesPreviewsOptions,
  ObservableKey,
  ObservableServiceContext,
  ObservableSortField,
  ObservableSortValues,
  ObservablesPageItem,
  ObservablesPreview,
} from '../types';
import type { PreviewAggregations } from '../utils';
import {
  assertSizeInRange,
  buildPreviewAggregations,
  buildSort,
  caseObservablesQuery,
  compareIds,
  compareSortValues,
  getPreviewSize,
  getTotal,
  isSortValues,
  keysQuery,
  logged,
  observableField,
  OLDEST_FIRST,
  sortValueFilters,
  throwOnErrors,
  toObservable,
} from '../utils';

/** Hits one search reads when it walks every match. */
const SCAN_PAGE_SIZE = 5_000;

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
  }: FindObservablesPageArgs): Promise<{ items: ObservablesPageItem[]; total: number }> {
    assertSizeInRange('perPage', perPage, { min: 1, max: MAX_DOCS_PER_PAGE });

    return logged(
      this.context.log,
      `find a page of the observables of case ${caseId}`,
      async () => {
        const filters: estypes.QueryDslQueryContainer[] = [];

        if (typeKeys != null && typeKeys.length > 0) {
          filters.push({ terms: { [observableField('type_key')]: typeKeys } });
        }

        if (search != null && search.length > 0) {
          filters.push({
            prefix: { [observableField('value')]: { value: search, case_insensitive: true } },
          });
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

  /** Reads just the IDs of a tie, then loads at most one page of full observables in ID order. */
  private async findTiedItems(
    query: estypes.QueryDslQueryContainer,
    sortField: ObservableSortField,
    values: ObservableSortValues,
    size: number,
    afterId?: string
  ): Promise<ObservablesPageItem[]> {
    const filter = [query, ...sortValueFilters(sortField, values)];
    const group = await this.search({
      query: { bool: { filter } },
      _source: false,
      sort: ['_doc'],
      size: MAX_STORED_OBSERVABLES_PER_CASE,
      track_total_hits: true,
    });
    if (getTotal(group.hits.total) > group.hits.hits.length) {
      throw Boom.internal('Observable sort group exceeds the per-case storage limit');
    }

    const afterRawId =
      afterId != null
        ? this.context.savedObjectsSerializer.generateRawId(
            this.context.namespace,
            CASE_OBSERVABLE_SAVED_OBJECT,
            afterId
          )
        : undefined;
    const ids = group.hits.hits
      .map(({ _id }) => _id)
      .filter((id): id is string => id != null && (afterRawId == null || id > afterRawId))
      .sort(compareIds)
      .slice(0, size);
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
   * For each case, how many objects it holds and enough of its oldest to fill its response to 50
   * observables after the ones in its field, in one search for every case. The search reads as many
   * as the case with the most room needs, and none when every field is full. Cases without objects
   * are left out.
   */
  public async getPreviews(
    cases: CaseWithFieldObservables[],
    { ignoreErrors = false }: GetObservablesPreviewsOptions = {}
  ): Promise<Map<string, ObservablesPreview>> {
    const previews = new Map<string, ObservablesPreview>();
    const uniqueCaseIds = [...new Set(cases.map(({ id }) => id))];

    if (uniqueCaseIds.length === 0) {
      return previews;
    }

    const previewSize = getPreviewSize(cases);

    const search = logged(
      this.context.log,
      `get the observables previews of ${uniqueCaseIds.length} cases`,
      async () => {
        const response = await this.search<PreviewAggregations>({
          size: 0,
          query: caseObservablesQuery(uniqueCaseIds),
          aggs: buildPreviewAggregations(uniqueCaseIds, previewSize),
        });

        for (const { key, reverse } of response.aggregations?.refs.cases.caseIds.buckets ?? []) {
          previews.set(key, {
            count: reverse.doc_count,
            oldest: (reverse.oldest?.hits.hits ?? []).map((hit) => this.toObservableFromRaw(hit)),
          });
        }

        return previews;
      }
    );

    return ignoreErrors ? search.catch(() => new Map<string, ObservablesPreview>()) : search;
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
