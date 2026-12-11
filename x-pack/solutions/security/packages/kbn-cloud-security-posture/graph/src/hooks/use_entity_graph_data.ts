/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { buildEsQuery } from '@kbn/es-query';
import { useEntityStoreEuidApi } from '@kbn/entity-store/public';
import { getEntitySourceFieldsFromRecord } from '@kbn/cloud-security-posture-common/constants';
import { getEntityFilterFromSourceFields } from '../components/graph_investigation/entity_timeline_filters';
import type { UseFetchGraphDataParams, UseFetchGraphDataResult } from './use_fetch_graph_data';
import { useFetchGraphData } from './use_fetch_graph_data';

type EsQuery = UseFetchGraphDataParams['req']['query']['esQuery'];

export interface UseEntityGraphDataParams {
  /** Entity Store v2 entity ID (`entity.id`) the graph is centered on. */
  entityId: string;
  /**
   * The entity's Entity Store record, or just its identity fields. The graph only returns events
   * when it is given a query, and raw events carry no `entity.id`, so the query is built from these
   * fields: the same filter "Show this entity's actions" and "Show actions done to this entity"
   * add in the full graph. Without a record only the entity and its relationships are fetched.
   */
  entityRecord?: object | null;
  start: string;
  end: string;
  /** If false, nothing is fetched. Defaults to true. */
  enabled?: boolean;
}

/**
 * Fetches the graph of a single entity together with its events and alerts, in one request.
 *
 * With an `entityRecord` the request waits for the EUID API, which loads lazily: building the
 * filter earlier would fall back to broader identity fields.
 */
export const useEntityGraphData = ({
  entityId,
  entityRecord,
  start,
  end,
  enabled = true,
}: UseEntityGraphDataParams): UseFetchGraphDataResult => {
  const euidApi = useEntityStoreEuidApi() ?? undefined;
  const entityIds = useMemo(() => [{ id: entityId, isOrigin: true }], [entityId]);

  const esQuery = useMemo<EsQuery>(() => {
    if (!entityRecord || !euidApi) return undefined;

    const sourceFields = getEntitySourceFieldsFromRecord({
      entityId,
      record: entityRecord,
      euidApi,
    });
    const filter = getEntityFilterFromSourceFields(entityId, sourceFields, '', euidApi);
    return filter ? (buildEsQuery(undefined, [], [filter]) as EsQuery) : undefined;
  }, [entityId, entityRecord, euidApi]);

  const isWaitingForEuidApi = !!entityRecord && !euidApi;

  return useFetchGraphData({
    req: { query: { entityIds, start, end, esQuery } },
    options: {
      enabled: enabled && !isWaitingForEuidApi,
      refetchOnWindowFocus: false,
    },
  });
};
