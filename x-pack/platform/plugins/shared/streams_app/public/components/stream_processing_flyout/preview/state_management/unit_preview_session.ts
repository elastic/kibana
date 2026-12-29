/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  PREVIEW_FAILURE_KIND,
  type PreviewFailure,
} from '../../../../services/unit_preview_client/preview_failure';

/** The calls of the preview. Each can be told on its own that asking again is pointless. */
export const PREVIEW_CALL = {
  sample: 'sample',
  simulate: 'simulate',
} as const;
export type PreviewCall = (typeof PREVIEW_CALL)[keyof typeof PREVIEW_CALL];

/**
 * What outlives the flyout: whether a call told that asking again is pointless, so that the next
 * flyout does not ask either. Kibana logs each 501 and 503 of the preview routes as an error, and
 * neither goes away by asking again.
 */
export interface UnitPreviewSession {
  /** The answer that stopped the call, or `undefined` while it may be made. */
  getStopped: (call: PreviewCall) => PreviewFailure | undefined;
  /**
   * Stops a call for a failure that `isSessionStopping`. Without a preview service (a 503) no
   * call can answer, so that stops them all. A call the service cannot answer yet (a 501) says
   * nothing about the other.
   */
  stop: (call: PreviewCall, failure: PreviewFailure) => void;
}

/** A session in which every call may be made. */
export const createUnitPreviewSession = (): UnitPreviewSession => {
  const stopped: Partial<Record<PreviewCall, PreviewFailure>> = {};
  return {
    getStopped: (call) => stopped[call],
    stop: (call, failure) => {
      const calls =
        failure.kind === PREVIEW_FAILURE_KIND.notConfigured ? Object.values(PREVIEW_CALL) : [call];
      calls.forEach((stoppedCall) => {
        stopped[stoppedCall] = failure;
      });
    },
  };
};
