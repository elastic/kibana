/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mappings } from '@kbn/es-mappings';
import { WORKFLOW_RUN_NAME_MAX_LENGTH } from '@kbn/workflows';
import { STEP_USAGE_MAPPING, TOKEN_USAGE_MAPPING } from './common';

export const WORKFLOWS_EXECUTIONS_INDEX_MAPPINGS = {
  dynamic: false,
  properties: {
    spaceId: mappings.keyword(),
    id: mappings.keyword(),
    runName: mappings.wildcard({ ignore_above: WORKFLOW_RUN_NAME_MAX_LENGTH }),
    workflowId: mappings.keyword(),
    workflowUid: mappings.keyword(),
    managed: mappings.boolean(),
    managedBy: mappings.keyword(),
    originManagedWorkflowId: mappings.keyword(),
    managedVersion: mappings.long(),
    status: mappings.keyword(),
    workflowDefinition: mappings.object({
      enabled: false,
      properties: {},
    }),
    createdAt: mappings.date(),
    isTestRun: mappings.boolean(),
    // Only exists in single step test executions
    stepId: mappings.keyword(),
    createdBy: mappings.keyword(),
    executedBy: mappings.keyword(),
    executedByUser: mappings.object({
      properties: {
        name: mappings.keyword(),
        username: mappings.keyword(),
        profileUid: mappings.keyword(),
      },
    }),
    effectiveIdentity: mappings.object({
      properties: {
        type: mappings.keyword(),
        id: mappings.keyword(),
        mode: mappings.keyword(),
        profileUid: mappings.keyword(),
        activationId: mappings.keyword(),
      },
    }),
    startedAt: mappings.date(),
    finishedAt: mappings.date(),
    duration: mappings.long(),
    triggeredBy: mappings.keyword(),
    eventChainDepth: mappings.long(),
    eventChainVisitedWorkflowIds: mappings.keyword(),
    dispatchEventId: mappings.keyword(),
    // Object rather than nested: queries only ever match a single subfield.
    executionChain: mappings.object({
      properties: {
        executionId: mappings.keyword(),
        workflowId: mappings.keyword(),
        invocation: mappings.keyword(),
      },
    }),
    concurrencyGroupKey: mappings.keyword(),
    quotaKey: mappings.keyword(),
    // Aggregated token usage across all token-consuming steps, accumulated
    // incrementally as each step finishes.
    usage: TOKEN_USAGE_MAPPING,
    // Per-step token usage, retained on the workflow execution so callers can
    // query usage by producing step and resolved connector.
    stepUsage: STEP_USAGE_MAPPING,
    version: mappings.long(),
  },
};
