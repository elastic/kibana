/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useWorkflowsApi } from '@kbn/workflows-ui';
import { useMemo } from 'react';

const NO_NAMES: ReadonlyMap<string, string> = new Map();

/**
 * Names of the workflows the user can read. When one lookup for all ids fails (for example because
 * some of the workflows are not readable), the ids are looked up one by one, so the names of the
 * readable ones are kept.
 */
export const useWorkflowNames = (workflowIds: readonly string[]): ReadonlyMap<string, string> => {
  const api = useWorkflowsApi();
  const ids = useMemo(() => [...new Set(workflowIds)].sort(), [workflowIds]);

  const { data } = useQuery({
    queryKey: ['context_engine', 'workflow_names', ids],
    queryFn: async () => {
      const lookup = (batch: string[]) => api.mgetWorkflows({ ids: batch, source: ['id', 'name'] });
      const names = new Map<string, string>();
      let workflows: Awaited<ReturnType<typeof lookup>> = [];
      try {
        workflows = await lookup(ids);
      } catch {
        const settled = await Promise.allSettled(ids.map((id) => lookup([id])));
        workflows = settled.flatMap((result) =>
          result.status === 'fulfilled' ? result.value : []
        );
      }
      for (const { id, name } of workflows) {
        if (name) {
          names.set(id, name);
        }
      }
      return names;
    },
    enabled: ids.length > 0,
    keepPreviousData: true,
    retry: false,
  });

  return data ?? NO_NAMES;
};
