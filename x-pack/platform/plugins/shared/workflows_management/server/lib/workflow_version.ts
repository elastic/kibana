/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowProperties } from '../storage/workflow_storage';

export const INITIAL_WORKFLOW_VERSION = 1;

/** ACL-only writes need a distinct precondition even when two saves share a millisecond. */
export const nextWorkflowUpdatedAt = (previous: string, now: Date): string => {
  const timestamp = Date.parse(previous);
  return timestamp >= now.getTime() ? new Date(timestamp + 1).toISOString() : now.toISOString();
};

/** Monotonic definition version for the next successful primary write. */
export const getNextWorkflowVersion = (existing?: Pick<WorkflowProperties, 'version'>): number =>
  (existing?.version ?? 0) + 1;

/** Same trim normalization as managed `definitionHash`. */
const hasWorkflowYamlChanged = (
  previousYaml: string | undefined | null,
  nextYaml: string | undefined | null
): boolean => (previousYaml ?? '').trim() !== (nextYaml ?? '').trim();

/**
 * Assign definition version from fresh primary-index state.
 * Create (`existing` undefined) → 1. Update → bump only when YAML changed;
 * otherwise preserve.
 */
export const applyWorkflowVersion = (
  document: WorkflowProperties,
  existing?: WorkflowProperties
): WorkflowProperties => {
  if (existing && !hasWorkflowYamlChanged(existing.yaml, document.yaml)) {
    return {
      ...document,
      version: existing.version ?? INITIAL_WORKFLOW_VERSION,
    };
  }

  return {
    ...document,
    version: getNextWorkflowVersion(existing),
  };
};
