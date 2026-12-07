/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useMemoryClient } from '../memory/use_memory';
import type { MemorySummary } from '../memory/types';

/** The server's page-size limit for one memory request. */
const MEMORY_REQUEST_SIZE = 200;
/** Enough for 600 memories; beyond that the map shows the most recent ones. */
const MEMORY_MAX_REQUESTS = 3;

/** Every live memory page, for the knowledge map. Decision trees come from their own hook. */
export const useAllMemoryPages = () => {
  const client = useMemoryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['nightshift', 'wiki', 'all-memory'],
    enabled: client !== undefined,
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const pages: MemorySummary[] = [];
      let cursor: string | undefined;
      for (let request = 0; request < MEMORY_MAX_REQUESTS; request++) {
        const result = await client!.fetch('GET /internal/nightshift/memory/pages', {
          signal: signal ?? null,
          params: {
            query: {
              filter: 'all',
              size: MEMORY_REQUEST_SIZE,
              ...(cursor ? { cursor } : {}),
            },
          },
        });
        pages.push(...result.pages);
        cursor = result.cursor;
        if (!cursor || result.pages.length === 0) {
          break;
        }
      }
      return pages.filter((page) => !page.archived);
    },
  });
  return { memories: data ?? [], isLoading };
};
