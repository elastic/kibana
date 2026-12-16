/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { tags } from '@kbn/scout-security';
export {
  apiTest,
  RESPONSE_ACTION_STEPS_SPACE,
  RESPONSE_ACTION_STEPS_OTHER_SPACE,
} from './environment';
export type { ResponseActionStepsEnvironment } from './environment';
export {
  respondToAction,
  findHostActionIds,
  findActionIdsSince,
  expectNoNewAction,
  expectOneNewAction,
  findActionOriginSpaceIds,
} from './emulated_endpoint';
export type { EmulatedOutcome, SystemEsClient } from './emulated_endpoint';
export { responseActionStepRole } from './roles';
export {
  workflowsClient,
  stepOf,
  deleteLeftoverWorkflows,
  takeDispatchedActionIds,
} from './workflows_client';
export type {
  CreatedWorkflow,
  StepExecution,
  StepExecutionError,
  WorkflowExecution,
} from './workflows_client';
export { CASE_TIMEOUT_MS, responseActionStepCases } from './step_suite';
export type {
  ResponseActionStepCase,
  ResponseActionStepPrivilegeCase,
  ResponseActionStepSuiteContext,
  ResponseActionStepTestSpec,
} from './step_suite';
