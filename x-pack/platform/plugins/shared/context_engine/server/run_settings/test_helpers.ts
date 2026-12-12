/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AiIndexItem } from '../../common/http_api/ai_indices';
import type { ManagedAutomationKind } from '../../common/run_settings_model';
import { managedWorkflowIdFor } from './managed_automations';
import type { WorkflowObservation } from './workflow_state';

export const SPACE = 'default';

export const aiIndexOf = (overrides: Partial<AiIndexItem> = {}): AiIndexItem => ({
  id: 'support',
  managed: false,
  dest: { type: 'index', value: 'ai-index-idx-support' },
  automations: [],
  sources: [],
  traces: [],
  date_created: '2026-11-01T00:00:00.000Z',
  date_modified: '2026-11-01T00:00:00.000Z',
  ...overrides,
});

export const normalDreaming = {
  enabled: true,
  facts: [{ type: 'preference' }],
  entities: { nodes: [{ type: 'customer' }] },
  schedule: { interval: '24h' },
  maintenance: { enabled: true, schedule: { interval: '24h' } },
};

export const managedObservation = (
  kind: ManagedAutomationKind,
  overrides: Partial<WorkflowObservation> = {}
): WorkflowObservation => ({
  workflowId: managedWorkflowIdFor(kind, 'support', SPACE),
  name: kind,
  owner: 'managed',
  kind,
  scheduled: true,
  intervalMinutes: 1440,
  enabled: true,
  valid: true,
  ...overrides,
});

export const customObservation = (
  overrides: Partial<WorkflowObservation> = {}
): WorkflowObservation => ({
  workflowId: 'custom-1',
  name: 'My automation',
  owner: 'custom',
  scheduled: true,
  intervalMinutes: 60,
  enabled: true,
  valid: true,
  ...overrides,
});
