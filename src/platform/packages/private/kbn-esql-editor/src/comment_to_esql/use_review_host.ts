/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useMemo, useRef, type MutableRefObject } from 'react';
import type { PreviewPendingRef } from './preview_pending';

/** Hooks a pending AI review into the query actions: running accepts it, replacing the query dismisses it. */
export interface PendingReviewActions {
  /** Accepts the pending review, which submits the resulting query itself; false if nothing was pending. */
  accept: () => boolean;
  /** Ends the pending review and removes its generated lines from the editor. */
  dismiss: () => void;
  /** Cancels AI requests still running, whose result would belong to the previous query. */
  cancel: () => void;
}

/** What every AI review (comment to ES|QL, fix with AI, visor) needs from the editor. */
export interface ReviewHost {
  previewPendingRef: PreviewPendingRef;
  /** Publishes the text of the editor as the query, unless it already is the committed query. */
  publishQuery: (query: string) => void;
  /** Ends whichever review is pending, so that a new one can start. */
  dismissAllReviews: () => void;
}

interface UseReviewHostResult {
  host: ReviewHost;
  /** Read by the query actions and the editor API, filled in by `useAiReviews`. */
  pendingReviewRef: MutableRefObject<PendingReviewActions>;
}

interface UseReviewHostParams {
  /** The query the editor was last given from outside. */
  committedQueryRef: MutableRefObject<string>;
  onQueryUpdate: (query: string) => void;
}

/**
 * Creates what the AI reviews share with the editor. `pendingReviewRef` is read by the query
 * actions and the editor API, and is filled in by whoever owns the reviews (`useAiReviews`).
 */
export const useReviewHost = ({
  committedQueryRef,
  onQueryUpdate,
}: UseReviewHostParams): UseReviewHostResult => {
  const previewPendingRef = useRef(false);
  const pendingReviewRef = useRef<PendingReviewActions>({
    accept: () => false,
    dismiss: () => {},
    cancel: () => {},
  });

  // The editor reports a query replaced from outside, such as a tab switch, as a model change
  // too. That text is already the committed query, so it must not be echoed back as an edit.
  const publishQuery = useCallback(
    (value: string) => {
      if (value !== committedQueryRef.current) onQueryUpdate(value);
    },
    [committedQueryRef, onQueryUpdate]
  );

  const dismissAllReviews = useCallback(() => pendingReviewRef.current.dismiss(), []);

  const host = useMemo<ReviewHost>(
    () => ({ previewPendingRef, publishQuery, dismissAllReviews }),
    [publishQuery, dismissAllReviews]
  );

  return { host, pendingReviewRef };
};
