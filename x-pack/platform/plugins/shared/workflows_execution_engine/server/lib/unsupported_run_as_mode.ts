/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { findRunAsMode } from '@kbn/workflows';
import type { WorkflowEffectiveIdentity, WorkflowSettings } from '@kbn/workflows';

export const UNSUPPORTED_INITIATOR =
  'Run as initiator requires an authenticated user running a manual workflow or test. Choose Owner or a service account for background runs.';

/** Check both snapshots on rollback, even if the flag that allowed saving a mode is now off. */
export const getUnsupportedRunAsError = (
  settings?: WorkflowSettings | null,
  identity?: WorkflowEffectiveIdentity
): { type: 'UnsupportedRunAsModeError'; message: string } | undefined => {
  const mode =
    identity?.type === 'user'
      ? identity.mode
      : (findRunAsMode(settings?.run_as ?? '') ?? findRunAsMode(identity?.id ?? ''));
  if (!mode) return;
  return {
    type: 'UnsupportedRunAsModeError',
    message:
      mode === 'initiator'
        ? UNSUPPORTED_INITIATOR
        : `Run as ${mode} isn't supported on this path yet.`,
  };
};

export const assertRunAsSupported = (
  settings?: WorkflowSettings | null,
  identity?: WorkflowEffectiveIdentity
): void => {
  const error = getUnsupportedRunAsError(settings, identity);
  if (error) throw Boom.badRequest(error.message);
};
