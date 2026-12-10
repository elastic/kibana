/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@kbn/react-query';
import { lastValueFrom } from 'rxjs';
import { number } from 'io-ts';
import type { EsHitRecord } from '@kbn/discover-utils/types';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import type { CspClientPluginStartDeps } from '@kbn/cloud-security-posture/src/types';
import type { DataView } from '@kbn/data-views-plugin/common';
import { useEntityStoreEuidApi } from '@kbn/entity-store/public';
import type { EntityStoreEuidApi } from '@kbn/entity-store/public';
import {
  DOCUMENT_TYPE_EVENT,
  DOCUMENT_TYPE_ALERT,
} from '@kbn/cloud-security-posture-common/schema/graph/v1';
import { ENTITY_NAMESPACE_SOURCE_FIELDS } from '@kbn/cloud-security-posture-common/constants';
import { showDetailsErrorToast } from '../utils';
import type { EventItem, AlertItem } from './components/grouped_item/types';
import { resolveActorAndTargets } from './resolve_actor_and_targets';

// Minimal shape of an ES hit we care about. (Avoid pulling large shared types until needed.)
export interface DocumentHit<_Source = unknown> {
  _id: string;
  _index?: string;
  _score?: number | null;
  _source?: _Source;
  fields?: Record<string, unknown>;
  sort?: unknown[];
}

export interface UseFetchDocumentDetailsParams {
  /** Index (or index pattern) where the documents live */
  dataViewId: DataView['id'];
  /** Document ids to retrieve */
  ids: Array<string | undefined> | undefined;
  /** Optional flags */
  options: {
    /** Current page index (0-based) */
    pageIndex: number;
    /** Number of elements to fetch per page */
    pageSize: number;
    /** Enable / disable the underlying query (defaults true) */
    enabled?: boolean;
    /** Refetch on window focus (defaults true) */
    refetchOnWindowFocus?: boolean;
    /** Keep previous data flag (defaults false) */
    keepPreviousData?: boolean;
  };
}

export interface UseFetchDocumentDetailsResult {
  data: {
    page: (EventItem | AlertItem)[];
    total: number;
  };
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  error: unknown;
  /** Force a manual refresh */
  refresh: () => void;
}

/** Fields requested through the fields API, so the response stays small on wide alert indices. */
const ITEM_FIELDS = [
  '@timestamp',
  'event.id',
  'event.action',
  'source.ip',
  'source.geo.country_iso_code',
  ...ENTITY_NAMESPACE_SOURCE_FIELDS,
];

/** Build a search request for the provided ids */
export const buildDocumentsRequest = (
  dataViewId: DataView['id'],
  ids: string[],
  pageIndex: number,
  pageSize: number
) => ({
  index: dataViewId,
  size: pageSize,
  from: pageIndex * pageSize,
  ignore_unavailable: true,
  track_total_hits: true,
  // `_source` is kept: it is the only place unmapped fields live (alert indices map with
  // `dynamic: false`). The fields response adds what `_source` can lack in logsdb_columnar, the
  // constant_keyword values such as event.module and data_stream.dataset, so it only asks for the
  // namespace fields and the ones the item reads.
  fields: ITEM_FIELDS,
  query: {
    bool: {
      filter: [
        {
          ids: {
            values: ids,
          },
        },
      ],
    },
  },
});

type FlatDocument = Record<string, unknown>;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Flattens nested objects into dotted keys, so nested and already flat sources read the same. */
const flattenSource = (
  source: Record<string, unknown>,
  prefix = '',
  flat: FlatDocument = {}
): FlatDocument => {
  Object.entries(source).forEach(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(value)) {
      flattenSource(value, path, flat);
    } else {
      flat[path] = value;
    }
  });
  return flat;
};

/** The fields response wraps every value in an array: unwrap single values to match `_source`. */
const unwrapFieldValues = (fields: Record<string, unknown>): FlatDocument =>
  Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key,
      Array.isArray(value) && value.length === 1 ? value[0] : value,
    ])
  );

/**
 * Reads a hit as one flat map of dotted keys. `_source` can be nested (standard index mode) or flat
 * (logsdb_columnar, and alerts built from it); the fields response is added on top because it also
 * carries the values `_source` omits in logsdb_columnar.
 */
const buildFlatDocument = (hit: EsHitRecord): FlatDocument => ({
  ...flattenSource((hit._source ?? {}) as Record<string, unknown>),
  ...unwrapFieldValues((hit.fields ?? {}) as Record<string, unknown>),
});

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

/**
 * Normalizes a value to an array of strings.
 * - undefined/null → undefined
 * - single value → [string] (single element array)
 * - array → array of strings
 */
const normalizeToArray = (value: unknown): string[] | undefined => {
  if (value === undefined || value === null) return undefined;
  return (Array.isArray(value) ? value : [value]).map(String);
};

export const buildItemFromHit = (
  hit: EsHitRecord,
  euidApi: EntityStoreEuidApi | undefined
): EventItem | AlertItem => {
  const doc = buildFlatDocument(hit);
  const { actorId, targetIds } = euidApi
    ? resolveActorAndTargets(doc, euidApi)
    : { actorId: undefined, targetIds: [] };
  return {
    itemType: hit._index?.includes('alerts-security.alerts-')
      ? DOCUMENT_TYPE_ALERT
      : DOCUMENT_TYPE_EVENT,
    id: asString(doc['event.id']) ?? '',
    docId: hit._id,
    index: hit._index,
    timestamp: asString(doc['@timestamp']),
    action: asString(doc['event.action']),
    actor: actorId ? { id: actorId } : undefined,
    target: targetIds.length > 0 ? { ids: targetIds } : undefined,
    ips: normalizeToArray(doc['source.ip']),
    countryCodes: normalizeToArray(doc['source.geo.country_iso_code']),
  };
};

/**
 * Hook to fetch full document details for a list of document ids using a single
 * Elasticsearch search request (ids query). Returns an array of hits preserving
 * the ES hit structure so consumers can access source/fields as needed.
 */
export const useFetchDocumentDetails = <_Source = unknown>({
  dataViewId,
  ids,
  options,
}: UseFetchDocumentDetailsParams): UseFetchDocumentDetailsResult => {
  const missingDataView = !dataViewId;
  const {
    data: dataService,
    notifications: { toasts },
  } = useKibana<CoreStart & CspClientPluginStartDeps>().services;

  // Normalize & sanitize ids (remove undefined / empty, de-duplicate for a stable key)
  const normalizedIds = useMemo(
    () => (ids ? Array.from(new Set(ids.filter((v): v is string => !!v))) : []),
    [ids]
  );

  const queryKey = useMemo(
    () => [
      'useFetchDocumentDetails',
      dataViewId,
      normalizedIds.join(','),
      options.pageIndex,
      options.pageSize,
    ],
    [dataViewId, normalizedIds, options.pageIndex, options.pageSize]
  );

  const queryClient = useQueryClient();

  // Async-hydrated: `undefined` until the EUID chunk loads. Items are built from the raw hits
  // below, so rows gain their actor/targets when it arrives without refetching.
  const euidApi = useEntityStoreEuidApi() ?? undefined;

  const { isLoading, isFetching, isError, error, data } = useQuery(
    queryKey,
    async () => {
      if (missingDataView || normalizedIds.length === 0) {
        return { hits: [] as EsHitRecord[], total: 0 };
      }
      const search$ = dataService.search.search({
        params: buildDocumentsRequest(
          dataViewId,
          normalizedIds,
          options.pageIndex,
          options.pageSize
        ),
      });
      const response = await lastValueFrom(search$);
      const { hits } = response?.rawResponse;
      return {
        hits: hits.hits as EsHitRecord[],
        total: number.is(hits.total)
          ? hits.total
          : hits.total && number.is(hits.total.value)
            ? hits.total.value
            : 0,
      };
    },
    {
      enabled: !missingDataView && (options.enabled ?? true) && normalizedIds.length > 0,
      refetchOnWindowFocus: options.refetchOnWindowFocus ?? true,
      keepPreviousData: options.keepPreviousData ?? false,
      onError: (e: unknown) => showDetailsErrorToast(toasts, e),
    }
  );

  const page = useMemo(
    () => (data?.hits ?? []).map((hit) => buildItemFromHit(hit, euidApi)),
    [data?.hits, euidApi]
  );

  if (missingDataView) {
    return {
      data: { page: [], total: 0 },
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
      refresh: () => {},
    };
  }

  return {
    data: { page, total: data?.total ?? 0 },
    isLoading,
    isFetching,
    isError,
    error,
    refresh: () => {
      queryClient.invalidateQueries(queryKey);
    },
  };
};

export type { UseFetchDocumentDetailsParams as UseFetchDocumentDetailsHookParams };
