/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { useQueries, useQuery } from '@kbn/react-query';
import { useKibana } from '../../../hooks/use_kibana';
import {
  SHARED_INVESTIGATIONS_API_VERSION,
  SHARED_INVESTIGATIONS_URL,
} from '../../../data/investigations/shared_investigations_api';

export interface InvestigationInfo {
  id: string;
  title?: string;
  createdAt?: string;
  severity?: string;
  /** open, closed… as the investigation records it. */
  status?: string;
}

/** More than this and the filter lists the newest; the rest are still searchable by id. */
const MAX_LOOKUPS = 150;

/** A short, readable stand-in when an investigation's title cannot be read (it was deleted). */
export const shortInvestigationLabel = (id: string): string =>
  i18n.translate('xpack.nightshift.knowledge.investigation.fallback', {
    defaultMessage: 'Investigation {id}',
    values: { id: id.slice(0, 8) },
  });

/** The title shown for an investigation, with the short-id fallback. */
export const investigationLabel = (info: InvestigationInfo | undefined, id: string): string =>
  info?.title?.trim() ? info.title : shortInvestigationLabel(id);

const infoKey = (id: string) => ['nightshift', 'wiki', 'investigation', id] as const;

/** Reads one investigation, falling back to just its id when it no longer exists. */
const useFetchInvestigation = () => {
  const { http } = useKibana().services;
  return useCallback(
    async (id: string, signal?: AbortSignal): Promise<InvestigationInfo> => {
      try {
        const found = await http.get<{
          title?: string;
          created_at?: string;
          metadata?: { severity?: string; status?: string };
        }>(`${SHARED_INVESTIGATIONS_URL}/${encodeURIComponent(id)}`, {
          version: SHARED_INVESTIGATIONS_API_VERSION,
          signal,
        });
        return {
          id,
          title: found.title,
          createdAt: found.created_at,
          severity: found.metadata?.severity,
          status: found.metadata?.status,
        };
      } catch {
        return { id };
      }
    },
    [http]
  );
};

/** One investigation's title, date and severity; shares its cache with the batch below. */
export const useInvestigationInfo = (id: string | undefined): InvestigationInfo | undefined => {
  const fetchInvestigation = useFetchInvestigation();
  const { data } = useQuery({
    queryKey: infoKey(id ?? ''),
    enabled: id !== undefined,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: ({ signal }) => fetchInvestigation(id!, signal),
  });
  return data;
};

/**
 * Titles, dates and severities for the investigations wiki entries came from. Each is read once and
 * cached; ones that no longer exist fall back to a short id instead of failing.
 */
export const useInvestigationInfos = (ids: string[]) => {
  const fetchInvestigation = useFetchInvestigation();
  const limited = useMemo(() => ids.slice(0, MAX_LOOKUPS), [ids]);
  const results = useQueries({
    queries: limited.map((id) => ({
      queryKey: infoKey(id),
      staleTime: 10 * 60_000,
      retry: false,
      queryFn: ({ signal }: { signal?: AbortSignal }) => fetchInvestigation(id, signal),
    })),
  });
  const infos = useMemo(
    () =>
      new Map(
        results.flatMap((result) => (result.data ? [[result.data.id, result.data] as const] : []))
      ),
    // `results` is a new array each render; its data only changes when a lookup lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [results.map((result) => result.dataUpdatedAt).join(',')]
  );
  const labelOf = useCallback((id: string) => investigationLabel(infos.get(id), id), [infos]);
  return { infos, labelOf };
};
