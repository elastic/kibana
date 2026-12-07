/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../hooks/use_kibana';
import {
  SHARED_INVESTIGATIONS_API_VERSION,
  SHARED_INVESTIGATIONS_URL,
} from '../../../data/investigations/shared_investigations_api';

/** The title of the investigation an entry was learned in, for "Learned in <title>". */
export const useInvestigationTitle = (id: string | undefined): string | undefined => {
  const { http } = useKibana().services;
  const { data } = useQuery({
    queryKey: ['nightshift', 'wiki', 'investigation-title', id],
    enabled: id !== undefined,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: ({ signal }) =>
      http.get<{ title?: string }>(`${SHARED_INVESTIGATIONS_URL}/${encodeURIComponent(id!)}`, {
        version: SHARED_INVESTIGATIONS_API_VERSION,
        signal,
      }),
  });
  return data?.title || undefined;
};
