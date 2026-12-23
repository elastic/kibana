/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useUnitReview } from './use_unit_review';

interface Props {
  isSaving: boolean;
  hasUnsavedChanges: boolean;
}

const renderReview = (saveUnit = () => true) => {
  const discardBeforeLeaving = jest.fn(async () => undefined);
  const view = renderHook(
    ({ isSaving, hasUnsavedChanges }: Props) =>
      useUnitReview({ saveUnit, isSaving, hasUnsavedChanges, discardBeforeLeaving }),
    { initialProps: { isSaving: false, hasUnsavedChanges: true } }
  );
  return { ...view, discardBeforeLeaving };
};

describe('useUnitReview', () => {
  it.each([true, false])('returns whether the Save started: %s', (started) => {
    const { result } = renderReview(() => started);
    let returned: boolean | undefined;

    act(() => {
      returned = result.current.saveFromReview();
    });

    expect(returned).toBe(started);
    expect(result.current.reviewSaveStarted).toBe(started);
  });

  it('settles a leave attempt as saved once the Save from its review lands', async () => {
    const { result, rerender } = renderReview();
    let leave: Promise<boolean> | undefined;
    act(() => {
      leave = result.current.reviewBeforeLeaving();
    });
    act(() => result.current.saveFromReview());
    rerender({ isSaving: true, hasUnsavedChanges: true });
    rerender({ isSaving: false, hasUnsavedChanges: false });

    await expect(leave).resolves.toBe(true);
    expect(result.current.isReviewOpen).toBe(false);
  });

  it('settles a leave attempt as not saved when a later leave modal discards after its Save failed', async () => {
    const { result, rerender, discardBeforeLeaving } = renderReview();
    let leave: Promise<boolean> | undefined;
    act(() => {
      leave = result.current.reviewBeforeLeaving();
    });
    act(() => result.current.saveFromReview());
    rerender({ isSaving: true, hasUnsavedChanges: true });
    rerender({ isSaving: false, hasUnsavedChanges: true });

    await act(async () => {
      await result.current.leaveDiscard();
    });
    rerender({ isSaving: false, hasUnsavedChanges: false });

    expect(discardBeforeLeaving).toHaveBeenCalledTimes(1);
    await expect(leave).resolves.toBe(false);
    expect(result.current.isReviewOpen).toBe(false);
  });
});
