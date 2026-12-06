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

export const ENDPOINT_POLICY_MANAGEMENT_FIELD_REFERENCE_WORKFLOW_ID =
  'system-security-endpoint-policy-management-field-reference';
export const ENDPOINT_POLICY_MANAGEMENT_LIST_WORKFLOW_ID =
  'system-security-endpoint-policy-management-list';
export const ENDPOINT_POLICY_MANAGEMENT_GET_WORKFLOW_ID =
  'system-security-endpoint-policy-management-get';
export const ENDPOINT_POLICY_MANAGEMENT_BASELINE_WORKFLOW_ID =
  'system-security-endpoint-policy-management-baseline';
export const ENDPOINT_POLICY_MANAGEMENT_COMPARE_WORKFLOW_ID =
  'system-security-endpoint-policy-management-compare';
export const ENDPOINT_POLICY_MANAGEMENT_ROLLOUT_WORKFLOW_ID =
  'system-security-endpoint-policy-management-rollout';
export const ENDPOINT_POLICY_MANAGEMENT_ASSESS_WORKFLOW_ID =
  'system-security-endpoint-policy-management-assess';
export const ENDPOINT_POLICY_MANAGEMENT_APPLY_WORKFLOW_ID =
  'system-security-endpoint-policy-management-apply';

const MANAGEMENT = {
  enablement: 'enforced',
  lifecycle: 'static',
  versionStrategy: 'auto',
} as const;

export const ENDPOINT_POLICY_MANAGEMENT_FIELD_REFERENCE_WORKFLOW = {
  billable: false,
  id: ENDPOINT_POLICY_MANAGEMENT_FIELD_REFERENCE_WORKFLOW_ID,
  management: MANAGEMENT,
  pluginId: 'securitySolution',
  version: 1,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'field_reference.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;

export const ENDPOINT_POLICY_MANAGEMENT_LIST_WORKFLOW = {
  billable: false,
  id: ENDPOINT_POLICY_MANAGEMENT_LIST_WORKFLOW_ID,
  management: MANAGEMENT,
  pluginId: 'securitySolution',
  version: 1,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'list.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;

export const ENDPOINT_POLICY_MANAGEMENT_GET_WORKFLOW = {
  billable: false,
  id: ENDPOINT_POLICY_MANAGEMENT_GET_WORKFLOW_ID,
  management: MANAGEMENT,
  pluginId: 'securitySolution',
  version: 1,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'get.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;

export const ENDPOINT_POLICY_MANAGEMENT_BASELINE_WORKFLOW = {
  billable: false,
  id: ENDPOINT_POLICY_MANAGEMENT_BASELINE_WORKFLOW_ID,
  management: MANAGEMENT,
  pluginId: 'securitySolution',
  version: 1,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'baseline.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;

export const ENDPOINT_POLICY_MANAGEMENT_COMPARE_WORKFLOW = {
  billable: false,
  id: ENDPOINT_POLICY_MANAGEMENT_COMPARE_WORKFLOW_ID,
  management: MANAGEMENT,
  pluginId: 'securitySolution',
  version: 1,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'compare.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;

export const ENDPOINT_POLICY_MANAGEMENT_ROLLOUT_WORKFLOW = {
  billable: false,
  id: ENDPOINT_POLICY_MANAGEMENT_ROLLOUT_WORKFLOW_ID,
  management: MANAGEMENT,
  pluginId: 'securitySolution',
  version: 1,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'rollout.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;

export const ENDPOINT_POLICY_MANAGEMENT_ASSESS_WORKFLOW = {
  billable: false,
  id: ENDPOINT_POLICY_MANAGEMENT_ASSESS_WORKFLOW_ID,
  management: MANAGEMENT,
  pluginId: 'securitySolution',
  version: 1,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'assess.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;

export const ENDPOINT_POLICY_MANAGEMENT_APPLY_WORKFLOW = {
  billable: false,
  id: ENDPOINT_POLICY_MANAGEMENT_APPLY_WORKFLOW_ID,
  management: MANAGEMENT,
  pluginId: 'securitySolution',
  version: 1,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'apply.yaml');
  },
} as const satisfies ManagedWorkflowDefinition;

export const ENDPOINT_POLICY_MANAGEMENT_WORKFLOW_IDS = [
  ENDPOINT_POLICY_MANAGEMENT_FIELD_REFERENCE_WORKFLOW_ID,
  ENDPOINT_POLICY_MANAGEMENT_LIST_WORKFLOW_ID,
  ENDPOINT_POLICY_MANAGEMENT_GET_WORKFLOW_ID,
  ENDPOINT_POLICY_MANAGEMENT_BASELINE_WORKFLOW_ID,
  ENDPOINT_POLICY_MANAGEMENT_COMPARE_WORKFLOW_ID,
  ENDPOINT_POLICY_MANAGEMENT_ROLLOUT_WORKFLOW_ID,
  ENDPOINT_POLICY_MANAGEMENT_ASSESS_WORKFLOW_ID,
  ENDPOINT_POLICY_MANAGEMENT_APPLY_WORKFLOW_ID,
] as const;
