/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { KibanaRequest } from '@kbn/core/server';
import { findRunAsMode, getRunAsServiceAccountId } from '@kbn/workflows';
import type { WorkflowEffectiveIdentity, WorkflowExecutionEngineModel } from '@kbn/workflows';
import { assertRunAsSupported } from './unsupported_run_as_mode';

export interface RunRequests {
  /** Who started the run. The access check, `executedBy` and the inline or task choice use it. */
  starterRequest: KibanaRequest;
  /** The request the run's task is scheduled with, or an inline run uses. */
  runRequest: KibanaRequest;
  /** Whose identity the run acts as, when it isn't the starter's. */
  effectiveIdentity?: WorkflowEffectiveIdentity;
}

/** Rejects reserved user `run_as` modes that this Kibana version cannot execute yet. */
export const assertRunAsModeSupported = (
  workflow: Pick<WorkflowExecutionEngineModel, 'definition'>
): void => {
  const runAs = workflow.definition?.settings?.run_as;
  const mode = runAs ? findRunAsMode(runAs) : undefined;
  if (mode) {
    throw Boom.badRequest(
      `Workflow run_as mode "${mode}" is not supported by this Kibana version.`
    );
  }
};

/** Resolves who started a run, and which credential and identity it runs with. */
export const resolveRunRequest = async ({
  starterRequest,
  workflow,
  inheritedIdentity,
}: {
  starterRequest: KibanaRequest;
  workflow: WorkflowExecutionEngineModel;
  inheritedIdentity?: WorkflowEffectiveIdentity;
}): Promise<RunRequests> => {
  const settings = workflow.definition?.settings;
  assertRunAsSupported(settings, inheritedIdentity);
  const serviceAccountId = getRunAsServiceAccountId(settings);
  const effectiveIdentity: WorkflowEffectiveIdentity | undefined =
    inheritedIdentity ??
    (serviceAccountId ? { type: 'service_account', id: serviceAccountId } : undefined);
  // A service account run mints its credential when it runs, so it is started with the starter's.
  return {
    starterRequest,
    runRequest: starterRequest,
    ...(effectiveIdentity ? { effectiveIdentity } : {}),
  };
};
