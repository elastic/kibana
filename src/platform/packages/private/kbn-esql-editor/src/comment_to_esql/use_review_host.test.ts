/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook } from '@testing-library/react';
import { useReviewHost } from './use_review_host';

const setup = (committedQuery = 'FROM logs') => {
  const committedQueryRef = { current: committedQuery };
  const onQueryUpdate = jest.fn();
  const hook = renderHook(
    (props: { onQueryUpdate: (query: string) => void }) =>
      useReviewHost({ committedQueryRef, onQueryUpdate: props.onQueryUpdate }),
    { initialProps: { onQueryUpdate } }
  );
  return { ...hook, committedQueryRef, onQueryUpdate };
};

describe('useReviewHost', () => {
  describe('publishQuery', () => {
    it('publishes text that differs from the committed query', () => {
      const { result, onQueryUpdate } = setup('FROM logs');

      result.current.host.publishQuery('FROM logs | LIMIT 10');

      expect(onQueryUpdate).toHaveBeenCalledWith('FROM logs | LIMIT 10');
    });

    // A query replaced from outside, such as a tab switch, is reported as a model change too.
    it('does not echo the committed query back as an edit', () => {
      const { result, onQueryUpdate } = setup('FROM logs');

      result.current.host.publishQuery('FROM logs');

      expect(onQueryUpdate).not.toHaveBeenCalled();
    });

    it('compares with the query committed now, not the one at render time', () => {
      const { result, onQueryUpdate, committedQueryRef } = setup('FROM logs');

      committedQueryRef.current = 'FROM metrics';
      result.current.host.publishQuery('FROM logs');
      result.current.host.publishQuery('FROM metrics');

      expect(onQueryUpdate).toHaveBeenCalledTimes(1);
      expect(onQueryUpdate).toHaveBeenCalledWith('FROM logs');
    });
  });

  describe('the pending review', () => {
    it('can be accepted, dismissed and cancelled before any review has registered', () => {
      const { result } = setup();

      expect(result.current.pendingReviewRef.current.accept()).toBe(false);
      expect(() => {
        result.current.pendingReviewRef.current.dismiss();
        result.current.pendingReviewRef.current.cancel();
        result.current.host.dismissAllReviews();
      }).not.toThrow();
    });

    it('is dismissed through whatever the reviews registered last', () => {
      const { result } = setup();
      const dismiss = jest.fn();
      result.current.pendingReviewRef.current = { accept: () => true, dismiss, cancel: jest.fn() };

      result.current.host.dismissAllReviews();

      expect(dismiss).toHaveBeenCalledTimes(1);
    });
  });

  describe('previewPendingRef', () => {
    it('starts with no preview pending', () => {
      const { result } = setup();

      expect(result.current.host.previewPendingRef.current).toBe(false);
    });

    it('stays the same flag across renders', () => {
      const { result, rerender, onQueryUpdate } = setup();
      const { previewPendingRef } = result.current.host;
      previewPendingRef.current = true;

      rerender({ onQueryUpdate });

      expect(result.current.host.previewPendingRef).toBe(previewPendingRef);
      expect(result.current.host.previewPendingRef.current).toBe(true);
    });
  });

  describe('identity', () => {
    it('keeps the same host while nothing it depends on changes', () => {
      const { result, rerender, onQueryUpdate } = setup();
      const { host, pendingReviewRef } = result.current;

      rerender({ onQueryUpdate });

      expect(result.current.host).toBe(host);
      expect(result.current.pendingReviewRef).toBe(pendingReviewRef);
    });

    it('publishes through the latest onQueryUpdate', () => {
      const { result, rerender } = setup();
      const latest = jest.fn();

      rerender({ onQueryUpdate: latest });
      result.current.host.publishQuery('FROM other');

      expect(latest).toHaveBeenCalledWith('FROM other');
    });
  });
});
