/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ManagedWorkflowDefinition } from '../../../types';
import { readManagedWorkflowYaml } from '../../read_managed_workflow_yaml';

export const CONTEXT_ENGINE_ACTION_RESOLVE_REVIEW_ITEM_WORKFLOW_ID =
  'system-context-engine-action-resolve-review-item';

/** Applies a change memory maintenance left for a person, once that person approves its proposal. */
export const CONTEXT_ENGINE_ACTION_RESOLVE_REVIEW_ITEM_WORKFLOW = {
  billable: false,
  id: CONTEXT_ENGINE_ACTION_RESOLVE_REVIEW_ITEM_WORKFLOW_ID,
  management: {
    enablement: 'restorable',
    lifecycle: 'static',
    versionStrategy: 'auto',
  },
  pluginId: 'contextEngine',
  version: 1,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'action_resolve_review_item.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;
