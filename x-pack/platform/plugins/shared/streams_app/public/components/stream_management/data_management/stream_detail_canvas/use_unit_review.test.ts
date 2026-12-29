/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import {
  createDefaultUnit,
  type Unit,
  type UnitConflict,
  type UnitPersistOptions,
} from '../../../../services/unit_repository';
import { useUnitReload, useUnitReview } from './use_unit_review';

interface Props {
  isSaving: boolean;
  hasUnsavedChanges: boolean;
  savedUnit?: Unit;
  saveConflict?: UnitConflict;
  saveError?: Error;
}

const conflictAt = (digit: string): UnitConflict => ({ currentRevision: digit.repeat(64) });
const loaded = createDefaultUnit();

const renderReview = (initialProps: Partial<Props> = {}) => {
  const saveUnit = jest.fn<boolean, [UnitPersistOptions?]>(() => true);
  const discardBeforeLeaving = jest.fn(async () => undefined);
  const view = renderHook(
    ({ savedUnit = loaded, saveConflict, saveError, ...props }: Props) =>
      useUnitReview({
        ...props,
        savedUnit,
        saveConflict,
        saveError,
        saveUnit,
        discardBeforeLeaving,
      }),
    { initialProps: { isSaving: false, hasUnsavedChanges: true, ...initialProps } }
  );
  return { ...view, saveUnit, discardBeforeLeaving };
};

describe('useUnitReview', () => {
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

  it('replaces the shown revision with a newer refusal and keeps it through unrelated failures', () => {
    const r2 = conflictAt('2');
    const r3 = conflictAt('3');
    const { result, rerender, saveUnit } = renderReview();
    act(() => result.current.openReview());
    act(() => result.current.saveFromReview());
    rerender({ isSaving: false, hasUnsavedChanges: true, saveConflict: r2 });

    act(() => result.current.saveAnywayFromReview(r2));
    expect(saveUnit).toHaveBeenLastCalledWith({ confirmedRevision: r2.currentRevision });
    rerender({ isSaving: true, hasUnsavedChanges: true, saveConflict: r2 });
    expect(result.current.refusedConflict).toBe(r2);
    rerender({ isSaving: false, hasUnsavedChanges: true, saveConflict: r3 });
    expect(result.current.refusedConflict).toBe(r3);
    expect(saveUnit).toHaveBeenCalledTimes(2);

    act(() => result.current.saveAnywayFromReview(r3));
    rerender({ isSaving: true, hasUnsavedChanges: true, saveConflict: r3 });
    const lost = new TypeError('Failed to fetch');
    rerender({ isSaving: false, hasUnsavedChanges: true, saveError: lost });

    expect(result.current.refusedConflict).toBe(r3);
    expect(result.current.reviewSaveError).toBe(lost);
    expect(saveUnit).toHaveBeenLastCalledWith({ confirmedRevision: r3.currentRevision });
  });
});

describe('useUnitReload', () => {
  interface ReloadProps {
    hasUnsavedChanges: boolean;
    isReloading: boolean;
  }

  const renderReload = (initialProps: Partial<ReloadProps> = {}) => {
    const reloadUnit = jest.fn(() => true);
    const closeReview = jest.fn();
    const view = renderHook(
      (props: ReloadProps) => useUnitReload({ ...props, reloadUnit, closeReview }),
      { initialProps: { hasUnsavedChanges: true, isReloading: false, ...initialProps } }
    );
    return { ...view, reloadUnit, closeReview };
  };

  it('loads the saved Map only on confirmation and closes once the load ends', () => {
    const { result, rerender, reloadUnit } = renderReload();
    act(() => result.current.requestReload());
    expect(result.current.isReloadConfirmOpen).toBe(true);
    expect(reloadUnit).not.toHaveBeenCalled();
    act(() => result.current.confirmReload());
    expect(reloadUnit).toHaveBeenCalledTimes(1);

    rerender({ hasUnsavedChanges: true, isReloading: true });
    expect(result.current.isReloadConfirmOpen).toBe(true);
    rerender({ hasUnsavedChanges: true, isReloading: false });
    expect(result.current.isReloadConfirmOpen).toBe(false);
  });

  it('reloads a Map without changes at once', () => {
    const { result, reloadUnit, closeReview } = renderReload({ hasUnsavedChanges: false });
    act(() => result.current.requestReload());

    expect(closeReview).toHaveBeenCalledTimes(1);
    expect(reloadUnit).toHaveBeenCalledTimes(1);
    expect(result.current.isReloadConfirmOpen).toBe(false);
  });
});
