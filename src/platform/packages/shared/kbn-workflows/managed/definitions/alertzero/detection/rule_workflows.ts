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
import {
  ALERTZERO_INTERNAL_WORKFLOW_MANAGEMENT,
  ALERTZERO_MANAGED_WORKFLOW_PLUGIN_ID,
  ALERTZERO_RULE_WORKFLOW_MANAGEMENT,
} from '../constants';

export const ALERTZERO_COVERAGE_REVIEW_WORKFLOW_ID = 'system-security-coverage-review';
export const ALERTZERO_COVERAGE_WORKER_WORKFLOW_ID = 'system-security-coverage-worker';
export const ALERTZERO_RULE_PREVIEW_WORKFLOW_ID = 'system-security-rule-preview';
export const ALERTZERO_RULE_TUNING_WORKER_WORKFLOW_ID = 'system-security-rule-tuning-worker';
export const ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID = 'system-security-rule-tuning-review';
export const ALERTZERO_RULE_CREATION_WORKFLOW_ID = 'system-security-rule-creation';
export const ALERTZERO_RULE_ABORT_STALE_PROPOSALS_WORKFLOW_ID =
  'system-security-rule-abort-stale-proposals';

export const ALERTZERO_COVERAGE_REVIEW_WORKFLOW = {
  billable: true,
  id: ALERTZERO_COVERAGE_REVIEW_WORKFLOW_ID,
  management: ALERTZERO_RULE_WORKFLOW_MANAGEMENT,
  pluginId: ALERTZERO_MANAGED_WORKFLOW_PLUGIN_ID,
  version: 8,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'coverage_review.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;

export const ALERTZERO_COVERAGE_WORKER_WORKFLOW = {
  billable: true,
  id: ALERTZERO_COVERAGE_WORKER_WORKFLOW_ID,
  management: ALERTZERO_RULE_WORKFLOW_MANAGEMENT,
  pluginId: ALERTZERO_MANAGED_WORKFLOW_PLUGIN_ID,
  version: 9,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'coverage_sweep.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;

export const ALERTZERO_RULE_PREVIEW_WORKFLOW = {
  billable: true,
  id: ALERTZERO_RULE_PREVIEW_WORKFLOW_ID,
  management: ALERTZERO_RULE_WORKFLOW_MANAGEMENT,
  pluginId: ALERTZERO_MANAGED_WORKFLOW_PLUGIN_ID,
  version: 4,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'rule_preview.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;

export const ALERTZERO_RULE_TUNING_WORKER_WORKFLOW = {
  billable: true,
  id: ALERTZERO_RULE_TUNING_WORKER_WORKFLOW_ID,
  management: ALERTZERO_RULE_WORKFLOW_MANAGEMENT,
  pluginId: ALERTZERO_MANAGED_WORKFLOW_PLUGIN_ID,
  version: 35,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'tuning_sweep.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;

export const ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW = {
  billable: true,
  id: ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID,
  management: ALERTZERO_RULE_WORKFLOW_MANAGEMENT,
  pluginId: ALERTZERO_MANAGED_WORKFLOW_PLUGIN_ID,
  version: 37,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'tuning_review.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;

export const ALERTZERO_RULE_CREATION_WORKFLOW = {
  billable: true,
  id: ALERTZERO_RULE_CREATION_WORKFLOW_ID,
  management: ALERTZERO_RULE_WORKFLOW_MANAGEMENT,
  pluginId: ALERTZERO_MANAGED_WORKFLOW_PLUGIN_ID,
  version: 7,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'coverage_rule_creation.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;

// Only the Coverage and Tuning sweeps start it, so a disabled copy would silently break both.
export const ALERTZERO_RULE_ABORT_STALE_PROPOSALS_WORKFLOW = {
  billable: true,
  id: ALERTZERO_RULE_ABORT_STALE_PROPOSALS_WORKFLOW_ID,
  management: ALERTZERO_INTERNAL_WORKFLOW_MANAGEMENT,
  pluginId: ALERTZERO_MANAGED_WORKFLOW_PLUGIN_ID,
  version: 1,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'abort_stale_proposals.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;
