/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunnelPage, FunnelSessionTimes } from '../../../common/funnel';

interface PageBucket {
  key: string | number;
  doc_count: number;
}

interface SessionBucket {
  key: string | number;
  steps: {
    buckets: Array<{ doc_count: number; first: { value: number | null } }>;
  };
}

/** The pages by views, as they are listed. */
export const toFunnelPages = (buckets: PageBucket[]): FunnelPage[] =>
  buckets.map(({ key, doc_count: views }) => ({ path: String(key), views }));

/** When each session first did each step, the way `computeFunnel` reads them. */
export const toFunnelSessions = (buckets: SessionBucket[]): FunnelSessionTimes[] =>
  buckets.map(({ key, steps }) => ({
    sessionId: String(key),
    firstTimestamps: steps.buckets.map(({ doc_count: hits, first }) =>
      hits > 0 && first.value !== null && Number.isFinite(first.value) ? first.value : null
    ),
  }));
