/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { InboundAdmission, InboundRateLimiter } from '@kbn/inbound-rate-limiter';
import type { WorkflowPageRef } from './page_secret';
import type { PageResponse } from './page_submission';
import { notFoundPage, rateLimitedPage } from './page_submission';
import type { WorkflowsManagementConfig } from '../config';

type PageRateLimitBudget = 'remoteAddress' | 'page';

// Each budget keeps at most this many keys. A full map refuses a new key until old windows end.
const MAX_KEYS = 10_000;

/** The limits of the public page routes. One instance per Kibana process. */
export interface PageRateLimits {
  limiter: InboundRateLimiter<PageRateLimitBudget>;
  admission: InboundAdmission;
}

export const createPageRateLimits = ({
  rateLimit,
  admission,
}: Pick<WorkflowsManagementConfig['pages'], 'rateLimit' | 'admission'>): PageRateLimits => ({
  limiter: new InboundRateLimiter<PageRateLimitBudget>({
    enabled: rateLimit.enabled,
    maxKeys: MAX_KEYS,
    budgets: {
      remoteAddress: {
        limit: rateLimit.remoteAddress.limit,
        windowMs: rateLimit.remoteAddress.window.asMilliseconds(),
      },
      page: {
        limit: rateLimit.page.limit,
        windowMs: rateLimit.page.window.asMilliseconds(),
      },
    },
  }),
  admission: new InboundAdmission({
    enabled: admission.enabled,
    maxInFlight: admission.maxInFlight,
    maxInFlightPerKey: admission.maxInFlightPerPage,
  }),
});

/** One key per page. The ids are what the URL claims until the secret matches. */
export const getPageKey = ({ spaceId, workflowId, pageId }: WorkflowPageRef): string =>
  `${spaceId}\0${workflowId}\0${pageId}`;

/**
 * One key per socket and page. The route does not read `X-Forwarded-For`, so on Cloud the socket
 * is often the shared proxy. Keying on the page too keeps one bad link from blocking every page.
 */
export const getRemoteAddressKey = (request: KibanaRequest, ref: WorkflowPageRef): string =>
  `${request.socket.remoteAddress || 'unknown'}\0${getPageKey(ref)}`;

/**
 * Runs one page request inside the socket budget and the in-flight cap. A wrong secret spends the
 * socket budget. A thrown error answers the same 404 as a miss.
 */
export const limitPageRequest = async ({
  limits: { limiter, admission },
  ref,
  remoteAddressKey,
  run,
}: {
  limits: PageRateLimits;
  ref: WorkflowPageRef;
  remoteAddressKey: string;
  run: () => Promise<PageResponse>;
}): Promise<PageResponse> => {
  // A socket over its bad-secret budget gets the same 404 as any miss, so it learns nothing.
  // The audit log still records it as rate limited.
  if (!limiter.peek('remoteAddress', remoteAddressKey).allowed) {
    return { ...notFoundPage('address_rate_limited'), outcome: 'rate_limited' };
  }
  const admitted = admission.tryAdmit(getPageKey(ref));
  if (!admitted.allowed) {
    return rateLimitedPage('in_flight_limit', admitted.retryAfterSeconds);
  }
  try {
    const result = await run();
    if (result.reason === 'secret_mismatch') {
      limiter.record('remoteAddress', remoteAddressKey);
    }
    return result;
  } catch (error) {
    return { ...notFoundPage('unexpected_error'), outcome: 'error', error };
  } finally {
    admitted.release();
  }
};
