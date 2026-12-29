/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getReportFidelity, type GetReportFidelityParams } from '../../helpers/report_fidelity';
import type { GraphNode } from '../../types';

export const getReportFidelityNode = (params: GetReportFidelityParams): GraphNode => {
  const reportFidelity = getReportFidelity(params);
  return async (state) =>
    reportFidelity({
      sanitizedOriginalWorkflow: state.sanitized_original_workflow,
      generatedWorkflow: state.generated_workflow,
      subWorkflows: state.sub_workflows,
    });
};
