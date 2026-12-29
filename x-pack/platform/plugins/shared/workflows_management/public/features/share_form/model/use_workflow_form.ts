/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import {
  WORKFLOW_FORM_API_VERSION,
  workflowFormApiPath,
  workflowFormQueryKey,
} from './form_share_model';
import type { WorkflowFormResponse } from '../../../../common/forms';
import { useKibana } from '../../../hooks/use_kibana';

/** Loads a workflow form with its link and status. Waits until both ids are known. */
export const useWorkflowForm = (
  workflowId: string | undefined,
  formId: string | undefined,
  { enabled = true }: { enabled?: boolean } = {}
) => {
  const { http } = useKibana().services;
  return useQuery({
    queryKey: workflowFormQueryKey(workflowId ?? '', formId ?? ''),
    queryFn: () => {
      if (!workflowId || !formId) {
        throw new Error('Workflow form query ran without a workflow or form id');
      }
      return http.get<WorkflowFormResponse>(
        workflowFormApiPath(workflowId, formId),
        WORKFLOW_FORM_API_VERSION
      );
    },
    enabled: Boolean(workflowId && formId && enabled),
    refetchOnWindowFocus: false,
  });
};
