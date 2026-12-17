/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import {
  WORKFLOW_PAGE_API_VERSION,
  workflowPageApiPath,
  workflowPageQueryKey,
} from './page_share_model';
import type { WorkflowPageResponse } from '../../../../common/pages';
import { useKibana } from '../../../hooks/use_kibana';

/** Loads a workflow page with its link and status. Waits until both ids are known. */
export const useWorkflowPage = (
  workflowId: string | undefined,
  pageId: string | undefined,
  { enabled = true }: { enabled?: boolean } = {}
) => {
  const { http } = useKibana().services;
  return useQuery({
    queryKey: workflowPageQueryKey(workflowId ?? '', pageId ?? ''),
    queryFn: () => {
      if (!workflowId || !pageId) {
        throw new Error('Workflow page query ran without a workflow or page id');
      }
      return http.get<WorkflowPageResponse>(
        workflowPageApiPath(workflowId, pageId),
        WORKFLOW_PAGE_API_VERSION
      );
    },
    enabled: Boolean(workflowId && pageId && enabled),
    refetchOnWindowFocus: false,
  });
};
