/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { groupBy } from 'lodash';
import type { SavedObjectsClientContract } from '@kbn/core/server';
import { CASE_OBSERVABLE_SAVED_OBJECT, MAX_OBSERVABLES_PER_CASE } from '../../../common/constants';
import type { CaseSavedObject } from '../../common/types/case';
import type { ObservablePersistedAttributes } from '../../common/types/observable';
import type { ObservableKey } from '../../services/observables/types';
import {
  buildPreviewAggregations,
  caseObservablesQuery,
  getPreviewSize,
  OBSERVABLE_KEY_FIELDS,
  ownersFilter,
  type PreviewAggregations,
} from '../../services/observables/utils';

interface PreviewHit {
  _source: {
    [CASE_OBSERVABLE_SAVED_OBJECT]: Pick<ObservablePersistedAttributes, 'type_key' | 'value'>;
  };
}

/** Reads the oldest standalone values in one SO search, including for a cross-space reconciliation page. */
export const getObservablePreviews = async (
  savedObjectsClient: SavedObjectsClientContract,
  cases: CaseSavedObject[]
): Promise<Map<CaseSavedObject, ObservableKey[]>> => {
  const previews = new Map<CaseSavedObject, ObservableKey[]>();
  const withRoom = cases.flatMap((so) => {
    const { owner } = so.attributes;
    const observables = so.attributes.observables ?? [];
    return observables.length < MAX_OBSERVABLES_PER_CASE
      ? [{ so, id: so.id, space: so.namespaces?.[0] ?? 'default', owner, observables }]
      : [];
  });
  if (withRoom.length === 0) return previews;

  // Bucketing by reference alone trusts imported objects. Keep the case's own space and owner
  // together *inside* each aggregation, so a mismatched reference cannot fill its top hits.
  const groups = Object.values(
    groupBy(withRoom, ({ space, owner }) => JSON.stringify([space, owner]))
  );
  const scopes = groups.map((group, index) => {
    const [{ space, owner }] = group;
    const ids = group.map(({ id }) => id);
    return {
      name: `scope${index}`,
      space,
      group,
      aggregation: {
        filter: { bool: { filter: [{ term: { namespaces: space } }, ...ownersFilter([owner])] } },
        aggs: buildPreviewAggregations(
          ids,
          getPreviewSize(group),
          Object.values(OBSERVABLE_KEY_FIELDS)
        ),
      },
    };
  });

  const response = await savedObjectsClient.search<
    never,
    Record<string, PreviewAggregations<PreviewHit>>
  >({
    type: CASE_OBSERVABLE_SAVED_OBJECT,
    namespaces: [...new Set(scopes.map(({ space }) => space))],
    size: 0,
    allow_partial_search_results: false,
    query: caseObservablesQuery(withRoom.map(({ id }) => id)),
    aggs: Object.fromEntries(scopes.map(({ name, aggregation }) => [name, aggregation])),
  });

  if (response.timed_out || response._shards.failed > 0) {
    throw new Error('Incomplete case observable preview search');
  }
  for (const { group, name } of scopes) {
    const result = response.aggregations?.[name];
    if (!result) throw new Error('Missing case observable preview aggregation');
    const byId = new Map(
      result.refs.cases.caseIds.buckets.map(({ key, reverse }) => [key, reverse])
    );
    for (const { so, id } of group) {
      const hits = byId.get(id)?.oldest?.hits.hits;
      if (hits) {
        previews.set(
          so,
          hits.map(({ _source }) => {
            const { type_key: typeKey, value } = _source[CASE_OBSERVABLE_SAVED_OBJECT];
            return { typeKey, value };
          })
        );
      }
    }
  }
  return previews;
};
