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

export const SIGNIFICANT_EVENTS_KI_FEATURES_IDENTIFICATION_WORKFLOW_ID =
  'system-streams-ki-features-identification';
export const SIGNIFICANT_EVENTS_KI_QUERIES_GENERATION_WORKFLOW_ID =
  'system-streams-ki-queries-generation';
export const SIGNIFICANT_EVENTS_KI_VISUALIZATIONS_GENERATION_WORKFLOW_ID =
  'system-streams-ki-visualizations-generation';
export const SIGNIFICANT_EVENTS_KI_ONBOARDING_WORKFLOW_ID = 'system-streams-ki-onboarding';
export const SIGNIFICANT_EVENTS_KI_CONTINUOUS_ONBOARDING_WORKFLOW_ID =
  'system-streams-ki-continuous-onboarding';
export const SIGNIFICANT_EVENTS_KI_SYNC_WORKFLOW_ID = 'system-streams-ki-sync';

// lifecycle: 'static' — definition is fixed in code, not user-editable.
// versionStrategy: 'auto' — version bumps are handled automatically on install.
// enablement: 'enforced' — always enabled, cannot be disabled by the user.
const SIGNIFICANT_EVENTS_KI_WORKFLOW_MANAGEMENT = {
  lifecycle: 'static',
  versionStrategy: 'auto',
  enablement: 'enforced',
} as const;

// The continuous onboarding and sync workflows are installed per space on
// demand, with the space id as the workflow id suffix.
// lifecycle: 'dynamic' — instances are created and removed at runtime, so
// startup never treats them as orphans.
// enablement: 'restorable' — the enabled/disabled choice is preserved across
// upgrades instead of being reset from the YAML.
const SIGNIFICANT_EVENTS_KI_PER_SPACE_WORKFLOW_MANAGEMENT = {
  lifecycle: 'dynamic',
  versionStrategy: 'auto',
  enablement: 'restorable',
} as const;

export const SIGNIFICANT_EVENTS_KI_FEATURES_IDENTIFICATION_WORKFLOW = {
  id: SIGNIFICANT_EVENTS_KI_FEATURES_IDENTIFICATION_WORKFLOW_ID,
  pluginId: 'significantEvents',
  version: 7,
  billable: false,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'features_identification.yaml');
  },
  management: SIGNIFICANT_EVENTS_KI_WORKFLOW_MANAGEMENT,
} as const satisfies ManagedWorkflowDefinition;

export const SIGNIFICANT_EVENTS_KI_QUERIES_GENERATION_WORKFLOW = {
  id: SIGNIFICANT_EVENTS_KI_QUERIES_GENERATION_WORKFLOW_ID,
  pluginId: 'significantEvents',
  version: 4,
  billable: false,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'queries_generation.yaml');
  },
  management: SIGNIFICANT_EVENTS_KI_WORKFLOW_MANAGEMENT,
} as const satisfies ManagedWorkflowDefinition;

export const SIGNIFICANT_EVENTS_KI_VISUALIZATIONS_GENERATION_WORKFLOW = {
  id: SIGNIFICANT_EVENTS_KI_VISUALIZATIONS_GENERATION_WORKFLOW_ID,
  pluginId: 'significantEvents',
  version: 1,
  billable: false,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'visualizations_generation.yaml');
  },
  management: SIGNIFICANT_EVENTS_KI_WORKFLOW_MANAGEMENT,
} as const satisfies ManagedWorkflowDefinition;

export const SIGNIFICANT_EVENTS_KI_ONBOARDING_WORKFLOW = {
  id: SIGNIFICANT_EVENTS_KI_ONBOARDING_WORKFLOW_ID,
  pluginId: 'significantEvents',
  version: 14,
  billable: false,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'onboarding.yaml');
  },
  management: SIGNIFICANT_EVENTS_KI_WORKFLOW_MANAGEMENT,
} as const satisfies ManagedWorkflowDefinition;

export const SIGNIFICANT_EVENTS_KI_CONTINUOUS_ONBOARDING_WORKFLOW = {
  id: SIGNIFICANT_EVENTS_KI_CONTINUOUS_ONBOARDING_WORKFLOW_ID,
  pluginId: 'significantEvents',
  version: 6,
  billable: false,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'continuous_onboarding.yaml');
  },
  management: SIGNIFICANT_EVENTS_KI_PER_SPACE_WORKFLOW_MANAGEMENT,
} as const satisfies ManagedWorkflowDefinition;

// The sync (groundedness) sweep workflow is installed per space and enabled on
// demand by SyncWorkflowService, so it shares the continuous onboarding management.
export const SIGNIFICANT_EVENTS_KI_SYNC_WORKFLOW = {
  id: SIGNIFICANT_EVENTS_KI_SYNC_WORKFLOW_ID,
  pluginId: 'significantEvents',
  version: 2,
  billable: false,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'sync.yaml');
  },
  management: SIGNIFICANT_EVENTS_KI_PER_SPACE_WORKFLOW_MANAGEMENT,
} as const satisfies ManagedWorkflowDefinition;

/** Durable cleanup and onboarding scheduling after source catalog changes. */
export const SIGNIFICANT_EVENTS_SOURCE_RECONCILIATION_WORKFLOW_ID =
  'system-nightshift-source-reconciliation';

/** Queues source changes so a later edit cannot be dropped behind a running cleanup. */
export const SIGNIFICANT_EVENTS_SOURCE_RECONCILIATION_WORKFLOW = {
  id: SIGNIFICANT_EVENTS_SOURCE_RECONCILIATION_WORKFLOW_ID,
  pluginId: 'significantEvents',
  version: 1,
  billable: false,
  get yaml() {
    return readManagedWorkflowYaml(__dirname, 'source_reconciliation.yaml');
  },
  management: SIGNIFICANT_EVENTS_KI_WORKFLOW_MANAGEMENT,
} as const satisfies ManagedWorkflowDefinition;
