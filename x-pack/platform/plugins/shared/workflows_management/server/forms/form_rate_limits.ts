/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { InboundAdmission, InboundRateLimiter } from '@kbn/inbound-rate-limiter';
import type { WorkflowFormObjectRef, WorkflowFormRef } from './form_secret';
import type { FormResult } from './form_submission';
import { formNotFound, formRateLimited } from './form_submission';
import type { WorkflowsManagementConfig } from '../config';

// Each budget keeps at most this many keys. A full map refuses a new key until old windows end.
const MAX_KEYS = 10_000;

/** The limits of the public form routes. One instance per Kibana process. */
export interface FormRateLimits {
  limiter: InboundRateLimiter<'submissions' | 'uploads'>;
  admission: InboundAdmission;
}

export const createFormRateLimits = ({
  rateLimit,
  admission,
}: Pick<WorkflowsManagementConfig['forms'], 'rateLimit' | 'admission'>): FormRateLimits => ({
  limiter: new InboundRateLimiter({
    enabled: rateLimit.enabled,
    maxKeys: MAX_KEYS,
    budgets: {
      submissions: {
        limit: rateLimit.submissions.limit,
        windowMs: rateLimit.submissions.window.asMilliseconds(),
      },
      // POC: uploads reuse the submit limits as a separate budget.
      uploads: {
        limit: rateLimit.submissions.limit,
        windowMs: rateLimit.submissions.window.asMilliseconds(),
      },
    },
  }),
  admission: new InboundAdmission({
    enabled: admission.enabled,
    maxInFlight: admission.maxInFlight,
    maxInFlightPerKey: admission.maxInFlightPerForm,
  }),
});

/** One key per form, for the submit budget. */
export const getFormKey = ({ spaceId, workflowId, formId }: WorkflowFormRef): string =>
  `${spaceId}\0${workflowId}\0${formId}`;

/**
 * Runs one form request inside the in-flight cap. The cap counts per form the link id names, not per
 * secret, so a new secret does not get a new budget. A thrown error answers the same 404 as a miss.
 */
export const limitFormRequest = async ({
  limits: { admission },
  form: { spaceId, formObjectId },
  run,
}: {
  limits: FormRateLimits;
  form: WorkflowFormObjectRef;
  run: () => Promise<FormResult>;
}): Promise<FormResult> => {
  const admitted = admission.tryAdmit(`${spaceId}\0${formObjectId}`);
  if (!admitted.allowed) {
    return formRateLimited('in_flight_limit', admitted.retryAfterSeconds);
  }
  try {
    return await run();
  } catch (error) {
    return formNotFound('unexpected_error', error);
  } finally {
    admitted.release();
  }
};
