/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { InboundAdmission, InboundRateLimiter } from '@kbn/inbound-rate-limiter';
import type { WorkflowPageObjectRef, WorkflowPageRef } from './page_secret';
import type { PageResult } from './page_submission';
import { pageNotFound, pageRateLimited } from './page_submission';
import type { WorkflowsManagementConfig } from '../config';

// Each budget keeps at most this many keys. A full map refuses a new key until old windows end.
const MAX_KEYS = 10_000;

/** The limits of the public page routes. One instance per Kibana process. */
export interface PageRateLimits {
  limiter: InboundRateLimiter<'submissions' | 'uploads'>;
  admission: InboundAdmission;
}

export const createPageRateLimits = ({
  rateLimit,
  admission,
}: Pick<WorkflowsManagementConfig['pages'], 'rateLimit' | 'admission'>): PageRateLimits => ({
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
    maxInFlightPerKey: admission.maxInFlightPerPage,
  }),
});

/** One key per page, for the submit budget. */
export const getPageKey = ({ spaceId, workflowId, pageId }: WorkflowPageRef): string =>
  `${spaceId}\0${workflowId}\0${pageId}`;

/**
 * Runs one page request inside the in-flight cap. The cap counts per page the link id names, not per
 * secret, so a new secret does not get a new budget. A thrown error answers the same 404 as a miss.
 */
export const limitPageRequest = async ({
  limits: { admission },
  page: { spaceId, pageObjectId },
  run,
}: {
  limits: PageRateLimits;
  page: WorkflowPageObjectRef;
  run: () => Promise<PageResult>;
}): Promise<PageResult> => {
  const admitted = admission.tryAdmit(`${spaceId}\0${pageObjectId}`);
  if (!admitted.allowed) {
    return pageRateLimited('in_flight_limit', admitted.retryAfterSeconds);
  }
  try {
    return await run();
  } catch (error) {
    return pageNotFound('unexpected_error', error);
  } finally {
    admitted.release();
  }
};
