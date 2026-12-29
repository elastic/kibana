/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getResolveSubWorkflows,
  type GetResolveSubWorkflowsParams,
} from '../../helpers/resolve_sub_workflows';
import type { PrepareOriginalWorkflowNode } from '../../../../types';

export const getResolveSubWorkflowsNode = (
  params: GetResolveSubWorkflowsParams
): PrepareOriginalWorkflowNode => {
  const resolveSubWorkflows = getResolveSubWorkflows(params);
  return async (state) => resolveSubWorkflows({ original_workflow: state.original_workflow });
};
