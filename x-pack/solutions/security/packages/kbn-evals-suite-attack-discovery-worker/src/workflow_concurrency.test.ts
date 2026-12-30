/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getManagedWorkflowDefinition } from '@kbn/workflows/managed';
import { parse } from 'yaml';
import { RUNNER_WORKFLOW_ID } from './constants';
import { WORKFLOW_CONCURRENCY_MAX } from './floor_worker';

const FLOOR_WORKFLOW_ID = 'system-security-floor-attack-discovery';

const renderFloor = (): string => {
  const definition = getManagedWorkflowDefinition(FLOOR_WORKFLOW_ID) as
    | { yamlTemplate(values: Record<string, unknown>): string }
    | undefined;
  if (!definition) throw new Error(`${FLOOR_WORKFLOW_ID} is not in the managed registry`);
  return definition.yamlTemplate({
    settingsVersion: 1,
    autonomyLevel: 'manual',
    scheduleInterval: '24h',
    serviceAccountId: 'kibana/alertzero_attack_discovery',
  });
};

const readRunner = (): string => {
  const definition = getManagedWorkflowDefinition(RUNNER_WORKFLOW_ID) as
    | { yaml?: string }
    | undefined;
  if (!definition?.yaml) throw new Error(`${RUNNER_WORKFLOW_ID} is not in the managed registry`);
  return definition.yaml;
};

describe('floor and runner workflow concurrency', () => {
  // The active-execution page size is derived from WORKFLOW_CONCURRENCY_MAX, a copy of these yaml values.
  it.each([
    [FLOOR_WORKFLOW_ID, renderFloor],
    [RUNNER_WORKFLOW_ID, readRunner],
  ])('%s keeps the concurrency the worker setup assumes', (_id, readYaml) => {
    const { settings } = parse(readYaml()) as {
      settings?: { concurrency?: { max?: number; strategy?: string } };
    };
    expect(settings?.concurrency?.max).toBe(WORKFLOW_CONCURRENCY_MAX);
    expect(settings?.concurrency?.strategy).toBe('cancel-in-progress');
  });
});
