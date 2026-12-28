/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import { asSpaceId } from '@kbn/core-spaces-common';
import { isNotFoundError } from '@kbn/es-errors';
import { DEFAULT_ALERTS_INDEX } from '../../../../common/constants';
import { boundAlertEntities } from './bound_alert_entities';
import { REQUESTED_FIELDS, resolveAlertEntities, sourceFieldsFor } from './resolve_alert_entities';
import type { AlertEntityType } from './types';

const NO_ENTITIES = { entities: [], total: 0, truncated: false };

/**
 * Resolves the entities a set of detection alerts are about, as Entity Store ids with display
 * names. The ids are the ones rule-time enrichment stamped on the alerts; an alert without a stamp
 * gets its id computed in memory with the Entity Store's identity rules. The alerts index is always the one for `spaceId`, which the caller resolves from the
 * execution (see `resolveSpaceId`), and which is validated here so that a wildcard or a comma
 * cannot widen the search to other spaces' alerts.
 */
export const getAlertEntities = async ({
  abortSignal,
  alertIds,
  entityTypes,
  esClient,
  maxEntities,
  spaceId,
}: {
  abortSignal?: AbortSignal;
  alertIds: string[];
  entityTypes: readonly AlertEntityType[];
  esClient: ElasticsearchClient;
  maxEntities: number;
  spaceId: string;
}) => {
  const index = `${DEFAULT_ALERTS_INDEX}-${asSpaceId(spaceId)}`;
  // No `ignore_unavailable`: it would turn an alerts index the principal may not read into an
  // empty result. Only a space with no alerts index at all reads as having no entities.
  //
  // `allow_partial_search_results: false`: by default Elasticsearch answers a search with a shard
  // failure or timeout with a 200 and whatever the other shards returned, which here would be a
  // short entity list reported as complete. Rejecting it lets the caller say the alerts could not
  // be read instead.
  const response = await esClient
    .search(
      {
        allow_partial_search_results: false,
        expand_wildcards: ['open', 'hidden'],
        _source: sourceFieldsFor(entityTypes),
        fields: [...REQUESTED_FIELDS],
        index,
        query: { ids: { values: alertIds } },
        size: alertIds.length,
        sort: [{ '@timestamp': { order: 'desc' as const } }],
      },
      { signal: abortSignal }
    )
    .catch((error: unknown) => {
      if (isNotFoundError(error)) {
        return undefined;
      }

      throw error;
    });

  if (response == null) {
    return NO_ENTITIES;
  }

  // A backstop for a partial response that still arrives as a 200.
  if (response.timed_out || (response._shards?.failed ?? 0) > 0) {
    throw new Error('Could not read every alert: the search returned partial results');
  }

  return boundAlertEntities({
    found: resolveAlertEntities({ entityTypes, hits: response.hits?.hits ?? [] }),
    maxEntities,
  });
};
