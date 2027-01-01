/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { EsWorkflowExecution } from '@kbn/workflows';
import { assertRunAsSupported } from './unsupported_run_as_mode';

/** External resumes keep their wake task; interactive resumes hand off the approver's request. */
export const resolveResumeRequest = (
  {
    workflowDefinition,
    effectiveIdentity,
  }: Partial<Pick<EsWorkflowExecution, 'workflowDefinition' | 'effectiveIdentity'>>,
  approverRequest?: KibanaRequest
): KibanaRequest | undefined => {
  assertRunAsSupported(workflowDefinition?.settings, effectiveIdentity);
  // A bound run mints its service account when it resumes, with the approver as its caller.
  return approverRequest;
};
