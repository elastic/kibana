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
import {
  getReviewConflict,
  getReviewFinding,
  useUnitReload,
  useUnitReview,
} from './use_unit_review';
import type { UnitReviewCheck } from './use_unit_review_check';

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

const track = (leave: Promise<boolean>) => {
  const outcome: { saved?: boolean } = {};
  void leave.then((saved) => {
    outcome.saved = saved;
  });
  return outcome;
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

  it('sends no options with Save and only the shown revision with Save anyway', () => {
    const { result, saveUnit } = renderReview();
    act(() => result.current.openReview());
    act(() => result.current.saveFromReview());
    act(() => result.current.saveAnywayFromReview(conflictAt('2')));
    act(() => result.current.saveAnywayFromReview({ currentRevision: null }));

    expect(saveUnit.mock.calls).toStrictEqual([
      [],
      [{ confirmedRevision: '2'.repeat(64) }],
      [{ confirmedRevision: null }],
    ]);
  });

  it('keeps the review open on a refused Save and sends nothing more without a click', () => {
    const { result, rerender, saveUnit } = renderReview();
    act(() => result.current.openReview());
    act(() => result.current.saveFromReview());
    rerender({ isSaving: true, hasUnsavedChanges: true });
    const refused = conflictAt('2');
    rerender({
      isSaving: false,
      hasUnsavedChanges: true,
      saveConflict: refused,
      saveError: new Error('The saved Map has changed. Reload the page and try again.'),
    });

    expect(result.current.isReviewOpen).toBe(true);
    expect(result.current.refusedConflict).toBe(refused);
    expect(result.current.reviewSaveError).toBeUndefined();
    expect(saveUnit).toHaveBeenCalledTimes(1);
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

  it('keeps a change known before the review apart from the refusals of its Saves', () => {
    const prior = conflictAt('2');
    const { result, rerender } = renderReview({ saveConflict: prior });
    act(() => result.current.openReview());
    expect(result.current.refusedConflict).toBeUndefined();

    act(() => result.current.saveAnywayFromReview(prior));
    rerender({ isSaving: true, hasUnsavedChanges: true, saveConflict: prior });
    expect(result.current.refusedConflict).toBeUndefined();
    const rejected = new Error('Distributor unreachable');
    rerender({ isSaving: false, hasUnsavedChanges: true, saveError: rejected });

    expect(result.current.refusedConflict).toBeUndefined();
    expect(result.current.reviewSaveError).toBe(rejected);
  });

  it('forgets the refusals of its Saves once another saved Map replaces the one they were about', () => {
    const refused = conflictAt('2');
    const { result, rerender } = renderReview();
    act(() => result.current.openReview());
    act(() => result.current.saveFromReview());
    rerender({ isSaving: false, hasUnsavedChanges: true, saveConflict: refused });
    act(() => result.current.saveAnywayFromReview(refused));
    rerender({ isSaving: true, hasUnsavedChanges: true, saveConflict: refused });
    expect(result.current.refusedConflict).toBe(refused);

    rerender({ isSaving: false, hasUnsavedChanges: true, savedUnit: createDefaultUnit() });

    expect(result.current.refusedConflict).toBeUndefined();
  });

  it('forgets the refusals of a review once it closes', () => {
    const refused = conflictAt('2');
    const { result, rerender } = renderReview();
    act(() => result.current.openReview());
    act(() => result.current.saveFromReview());
    rerender({ isSaving: false, hasUnsavedChanges: true, saveConflict: refused });
    act(() => result.current.closeReview());
    act(() => result.current.openReview());

    expect(result.current.refusedConflict).toBeUndefined();
  });

  it('leaves a leave attempt pending after a refused Save and settles it once Save anyway lands', async () => {
    const refused = conflictAt('2');
    const { result, rerender } = renderReview();
    let outcome: { saved?: boolean } = {};
    act(() => {
      outcome = track(result.current.reviewBeforeLeaving());
    });
    act(() => result.current.saveFromReview());
    rerender({ isSaving: true, hasUnsavedChanges: true });
    rerender({ isSaving: false, hasUnsavedChanges: true, saveConflict: refused });
    await act(async () => {});

    expect(outcome.saved).toBeUndefined();
    expect(result.current.isReviewOpen).toBe(true);

    act(() => result.current.saveAnywayFromReview(refused));
    rerender({ isSaving: true, hasUnsavedChanges: true, saveConflict: refused });
    rerender({ isSaving: false, hasUnsavedChanges: false });
    await act(async () => {});

    expect(outcome.saved).toBe(true);
  });

  it('settles a leave attempt as not saved when its review reloads', async () => {
    const reloadUnit = jest.fn(() => true);
    const { result } = renderHook(() => {
      const review = useUnitReview({
        saveUnit: () => true,
        isSaving: false,
        hasUnsavedChanges: true,
        savedUnit: loaded,
        saveConflict: undefined,
        saveError: undefined,
        discardBeforeLeaving: async () => undefined,
      });
      const reload = useUnitReload({
        hasUnsavedChanges: true,
        isReloading: false,
        reloadUnit,
        closeReview: review.closeReview,
      });
      return { review, reload };
    });
    let leave: Promise<boolean> | undefined;
    act(() => {
      leave = result.current.review.reviewBeforeLeaving();
    });
    act(() => result.current.reload.requestReload());

    await expect(leave).resolves.toBe(false);
    expect(result.current.review.isReviewOpen).toBe(false);
    expect(result.current.reload.isReloadConfirmOpen).toBe(true);
    expect(reloadUnit).not.toHaveBeenCalled();
  });
});

describe('getReviewConflict', () => {
  const held = conflictAt('2');
  const verdict = conflictAt('3');
  const refused = conflictAt('4');

  it.each<{
    name: string;
    check: UnitReviewCheck;
    conflicts: { refusedConflict?: UnitConflict; savedUnitChange?: UnitConflict };
    expected: UnitConflict | undefined;
  }>([
    {
      name: 'the refusal of a Save from this review first',
      check: { status: 'valid', warnings: [], conflict: verdict },
      conflicts: { refusedConflict: refused, savedUnitChange: held },
      expected: refused,
    },
    {
      name: 'a stale valid verdict over the change the Map holds',
      check: { status: 'valid', warnings: [], conflict: verdict },
      conflicts: { savedUnitChange: held },
      expected: verdict,
    },
    {
      name: 'a stale invalid verdict',
      check: { status: 'invalid', errors: ['bad condition'], warnings: [], conflict: verdict },
      conflicts: {},
      expected: verdict,
    },
    {
      name: 'nothing when a current verdict supersedes the change the Map holds',
      check: { status: 'valid', warnings: [] },
      conflicts: { savedUnitChange: held },
      expected: undefined,
    },
    {
      name: 'the change the Map holds when the check could not run',
      check: { status: 'unavailable' },
      conflicts: { savedUnitChange: held },
      expected: held,
    },
    {
      name: 'nothing when the check could not run and no change is known',
      check: { status: 'unavailable' },
      conflicts: {},
      expected: undefined,
    },
    {
      name: 'nothing when a current invalid verdict supersedes the change the Map holds',
      check: { status: 'invalid', errors: ['bad condition'], warnings: [] },
      conflicts: { savedUnitChange: held },
      expected: undefined,
    },
    {
      name: 'the change the Map holds when local problems or no changes keep the check from running',
      check: { status: 'idle' },
      conflicts: { savedUnitChange: held },
      expected: held,
    },
    {
      name: 'the change the Map holds when the route rejects the check with 403',
      check: {
        status: 'invalid',
        errors: ['Missing privileges'],
        warnings: [],
        requestRejected: true,
      },
      conflicts: { savedUnitChange: held },
      expected: held,
    },
    {
      name: 'the change the Map holds when the route rejects the check with 413',
      check: {
        status: 'invalid',
        errors: ['The map is too large to save. Remove some components and try again.'],
        warnings: [],
        requestRejected: true,
      },
      conflicts: { savedUnitChange: held },
      expected: held,
    },
    {
      name: 'nothing while the check runs',
      check: { status: 'running' },
      conflicts: { savedUnitChange: held },
      expected: undefined,
    },
  ])('picks $name', ({ check, conflicts, expected }) => {
    expect(getReviewConflict(check, conflicts)).toBe(expected);
  });
});

describe('getReviewFinding', () => {
  const verdict = conflictAt('3');
  const refused = conflictAt('4');

  it.each<{
    name: string;
    check: UnitReviewCheck;
    refusedConflict?: UnitConflict;
    expected: { conflict?: UnitConflict } | undefined;
  }>([
    {
      name: 'the refusal of a Save from this review over a verdict',
      check: { status: 'valid', warnings: [], conflict: verdict },
      refusedConflict: refused,
      expected: { conflict: refused },
    },
    {
      name: 'the refusal of a Save from this review over a current verdict',
      check: { status: 'valid', warnings: [] },
      refusedConflict: refused,
      expected: { conflict: refused },
    },
    {
      name: 'a stale verdict',
      check: { status: 'invalid', errors: ['bad'], warnings: [], conflict: verdict },
      expected: { conflict: verdict },
    },
    {
      name: 'an unchanged saved Map for a current valid verdict',
      check: { status: 'valid', warnings: [] },
      expected: { conflict: undefined },
    },
    {
      name: 'an unchanged saved Map for a current invalid verdict',
      check: { status: 'invalid', errors: ['bad'], warnings: [] },
      expected: { conflict: undefined },
    },
    {
      name: 'nothing for a check the route rejected',
      check: { status: 'invalid', errors: ['no'], warnings: [], requestRejected: true },
      expected: undefined,
    },
    {
      name: 'nothing for a check that could not run',
      check: { status: 'unavailable' },
      expected: undefined,
    },
    {
      name: 'nothing for a check that did not run',
      check: { status: 'idle' },
      expected: undefined,
    },
    {
      name: 'nothing for a check that still runs',
      check: { status: 'running' },
      expected: undefined,
    },
  ])('finds $name', ({ check, refusedConflict, expected }) => {
    expect(getReviewFinding(check, refusedConflict)).toEqual(expected);
  });
});

describe('useUnitReload', () => {
  interface ReloadProps {
    hasUnsavedChanges: boolean;
    isReloading: boolean;
  }

  const renderReload = (initialProps: Partial<ReloadProps> = {}, { started = true } = {}) => {
    const reloadUnit = jest.fn(() => started);
    const closeReview = jest.fn();
    const view = renderHook(
      (props: ReloadProps) => useUnitReload({ ...props, reloadUnit, closeReview }),
      { initialProps: { hasUnsavedChanges: true, isReloading: false, ...initialProps } }
    );
    return { ...view, reloadUnit, closeReview };
  };

  it('closes the review and asks before a reload drops unsaved changes', () => {
    const { result, reloadUnit, closeReview } = renderReload();
    act(() => result.current.requestReload());

    expect(closeReview).toHaveBeenCalledTimes(1);
    expect(result.current.isReloadConfirmOpen).toBe(true);
    expect(reloadUnit).not.toHaveBeenCalled();
  });

  it('keeps the draft when the reload is cancelled', () => {
    const { result, reloadUnit } = renderReload();
    act(() => result.current.requestReload());
    act(() => result.current.cancelReload());

    expect(result.current.isReloadConfirmOpen).toBe(false);
    expect(reloadUnit).not.toHaveBeenCalled();
  });

  it('loads the saved Map only on confirmation and closes once the load ends', () => {
    const { result, rerender, reloadUnit } = renderReload();
    act(() => result.current.requestReload());
    act(() => result.current.confirmReload());
    expect(reloadUnit).toHaveBeenCalledTimes(1);

    rerender({ hasUnsavedChanges: true, isReloading: true });
    expect(result.current.isReloadConfirmOpen).toBe(true);
    // A failed load keeps the changes, and the Map reports why.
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

  it('closes the confirmation when the Map refuses the reload', () => {
    const { result, reloadUnit } = renderReload({}, { started: false });
    act(() => result.current.requestReload());
    act(() => result.current.confirmReload());

    expect(reloadUnit).toHaveBeenCalledTimes(1);
    expect(result.current.isReloadConfirmOpen).toBe(false);
  });

  it('keeps the review open when the Map refuses a reload without changes', () => {
    const { result, reloadUnit, closeReview } = renderReload(
      { hasUnsavedChanges: false },
      { started: false }
    );
    act(() => result.current.requestReload());

    expect(reloadUnit).toHaveBeenCalledTimes(1);
    expect(closeReview).not.toHaveBeenCalled();
    expect(result.current.isReloadConfirmOpen).toBe(false);
  });
});
