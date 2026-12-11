/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JourneyPage, JourneySession } from '../../../common/journey';

interface PageBucket {
  key: string | number;
  doc_count: number;
}

interface SessionBucket {
  key: string | number;
  path: {
    top: Array<{ metrics: Record<string, string | number | null> }>;
  };
}

/** The pages by views, as they are listed. */
export const toJourneyPages = (buckets: PageBucket[]): JourneyPage[] =>
  buckets.map(({ key, doc_count: views }) => ({ path: String(key), views }));

/** The pages each session viewed, in the order of the views, the way `computeJourney` reads them. */
export const toJourneySessions = (
  buckets: SessionBucket[],
  pageField: string
): JourneySession[] =>
  buckets.map(({ key, path }) => ({
    sessionId: String(key),
    pages: path.top.flatMap(({ metrics }) => {
      const page = metrics[pageField];
      return typeof page === 'string' ? [page] : [];
    }),
  }));
