/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import { EMPTY } from 'rxjs';
import { coreMock } from '@kbn/core/public/mocks';
import { createKbnUrlStateStorage } from '@kbn/kibana-utils-browser';
import { STREAMS_DEFAULT_UNIT_ID, UNIT_CHANGED_CODE } from '@kbn/streams-plugin/common';
import { createStreamsRepositoryClient } from '@kbn/streams-plugin/public/api';
import type { StreamsUnit } from '@kbn/streams-schema';
import {
  createDefaultUnit,
  createUnitRepository,
  type Unit,
  type UnitConflict,
  type UnitPersistOptions,
  type UnitRepository,
} from '../../../../services/unit_repository';
import { getUnitSources, withUnitSources } from '../../../streams_layout/sources/source_models';
import { SAVED_UNIT_POLL_INTERVAL_MS } from './canvas_constants';
import {
  CanvasStateContextProvider,
  useCanvasCanWatchSavedUnit,
  useCanvasEvents,
  useCanvasIsSaving,
  useCanvasPersistedUnit,
  useCanvasSaveConflict,
  useCanvasSaveError,
  useCanvasUnitChanges,
  useCanvasUnitSaveRequest,
} from './state_management';
import type { UnitSaveRequest } from './state_management/unit_save_request';
import {
  isSavedUnitReloadBusy,
  useSavedUnitWarning,
  useSavedUnitWatch,
} from './use_saved_unit_watch';
import { useUnitReload, useUnitReview } from './use_unit_review';
import { useUnitReviewCheck, type UnitReviewCheck } from './use_unit_review_check';

const INTERVAL = SAVED_UNIT_POLL_INTERVAL_MS;
const conflictAt = (digit: string): UnitConflict => ({ currentRevision: digit.repeat(64) });

interface StoredUnitCheck {
  signal: AbortSignal;
  answer: (conflict: UnitConflict | undefined) => Promise<void>;
  fail: () => Promise<void>;
}

// Each check waits for the test to answer it, and ignores abort like a transport that cannot cancel.
const createStoredUnitChecks = () => {
  const checks: StoredUnitCheck[] = [];
  const getStoredUnitChange = jest.fn(
    (signal: AbortSignal) =>
      new Promise<UnitConflict | undefined>((resolve, reject) => {
        checks.push({
          signal,
          answer: (conflict) => act(async () => resolve(conflict)),
          fail: () => act(async () => reject(new TypeError('Failed to fetch'))),
        });
      })
  );
  const lastCheck = (): StoredUnitCheck => {
    const check = checks[checks.length - 1];
    if (!check) {
      throw new Error('Expected a check of the saved Map');
    }
    return check;
  };
  return { getStoredUnitChange, lastCheck };
};

interface WatchProps {
  savedUnit: Unit;
  enabled: boolean;
  getStoredUnitChange: UnitRepository['getStoredUnitChange'];
}

const renderWatch = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const stored = createStoredUnitChecks();
  const props: WatchProps = {
    savedUnit: createDefaultUnit(),
    enabled,
    getStoredUnitChange: stored.getStoredUnitChange,
  };
  const view = renderHook((watchProps: WatchProps) => useSavedUnitWatch(watchProps), {
    initialProps: props,
  });
  return {
    ...view,
    ...stored,
    rerender: (next: Partial<WatchProps>) => view.rerender({ ...props, ...next }),
  };
};

const advance = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

const createMapWrapper = ({ load, persist }: Pick<UnitRepository, 'load' | 'persist'>) => {
  const core = coreMock.createStart();
  core.http.fetch.mockResolvedValue({ destinations: {} });
  return ({ children }: React.PropsWithChildren) =>
    React.createElement(
      CanvasStateContextProvider,
      {
        core,
        urlStateStorageContainer: createKbnUrlStateStorage({
          history: createMemoryHistory(),
          useHash: false,
        }),
        apiKeyGenerationDeps: {
          streamsRepositoryClient: createStreamsRepositoryClient(core),
          unitId: STREAMS_DEFAULT_UNIT_ID,
        },
        timeState: {
          timeRange: { from: 'now-15m', to: 'now' },
          asAbsoluteTimeRange: {
            from: '2026-01-01T00:00:00.000Z',
            to: '2026-01-01T00:15:00.000Z',
            mode: 'absolute',
          },
          start: Date.parse('2026-01-01T00:00:00.000Z'),
          end: Date.parse('2026-01-01T00:15:00.000Z'),
        },
        timeState$: EMPTY,
        loadUnitDefinition: load,
        persistUnitDefinition: persist,
      },
      children
    );
};

let visibilityState: DocumentVisibilityState = 'visible';

const changeVisibility = (next: DocumentVisibilityState) =>
  act(() => {
    visibilityState = next;
    document.dispatchEvent(new Event('visibilitychange'));
  });

beforeAll(() => {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibilityState,
  });
});

afterAll(() => {
  delete (document as { visibilityState?: unknown }).visibilityState;
});

beforeEach(() => {
  jest.useFakeTimers();
  visibilityState = 'visible';
});

afterEach(() => {
  jest.useRealTimers();
});

describe('useSavedUnitWatch', () => {
  describe('when it checks', () => {
    it('checks the saved Map a full interval after the Map loads and on each interval after that', async () => {
      const { getStoredUnitChange, lastCheck } = renderWatch();
      expect(getStoredUnitChange).not.toHaveBeenCalled();

      await advance(INTERVAL - 1);
      expect(getStoredUnitChange).not.toHaveBeenCalled();
      await advance(1);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(1);

      await lastCheck().answer(undefined);
      await advance(INTERVAL);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(2);
    });

    it('starts no check while the last one has not answered', async () => {
      const { getStoredUnitChange, lastCheck } = renderWatch();
      await advance(INTERVAL);
      await advance(INTERVAL * 3);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(1);

      await lastCheck().answer(undefined);
      await advance(INTERVAL);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(2);
    });

    it('checks nothing while the page is hidden and checks at once when it is back in view', async () => {
      const { getStoredUnitChange, lastCheck } = renderWatch();
      await advance(INTERVAL / 2);
      await changeVisibility('hidden');
      await advance(INTERVAL * 3);
      expect(getStoredUnitChange).not.toHaveBeenCalled();

      await changeVisibility('visible');
      await advance(0);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(1);

      await lastCheck().answer(undefined);
      await advance(INTERVAL);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(2);
    });

    it('aborts a running check when the page is hidden and ignores its late answer', async () => {
      const { result, getStoredUnitChange, lastCheck } = renderWatch();
      await advance(INTERVAL);
      const { signal, answer } = lastCheck();

      await changeVisibility('hidden');
      expect(signal.aborted).toBe(true);
      await answer(conflictAt('2'));

      expect(result.current).toBeUndefined();
      expect(getStoredUnitChange).toHaveBeenCalledTimes(1);
    });

    it('checks at once when a page that opened hidden comes into view', async () => {
      visibilityState = 'hidden';
      const { getStoredUnitChange } = renderWatch();
      await advance(INTERVAL * 3);
      expect(getStoredUnitChange).not.toHaveBeenCalled();

      await changeVisibility('visible');
      await advance(0);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(1);
    });

    it('checks nothing after a page that opened hidden unmounts', async () => {
      visibilityState = 'hidden';
      const { getStoredUnitChange, unmount } = renderWatch();
      unmount();

      await changeVisibility('visible');
      await advance(INTERVAL * 3);
      expect(getStoredUnitChange).not.toHaveBeenCalled();
    });

    it('aborts a running check and stops checking when it unmounts', async () => {
      const { getStoredUnitChange, lastCheck, unmount } = renderWatch();
      await advance(INTERVAL);
      unmount();

      expect(lastCheck().signal.aborted).toBe(true);
      await advance(INTERVAL * 3);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(1);
    });

    it('checks nothing while disabled and waits a full interval once enabled', async () => {
      const { getStoredUnitChange, rerender } = renderWatch({ enabled: false });
      await advance(INTERVAL * 3);
      expect(getStoredUnitChange).not.toHaveBeenCalled();

      rerender({ enabled: true });
      await advance(INTERVAL - 1);
      expect(getStoredUnitChange).not.toHaveBeenCalled();
      await advance(1);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(1);
    });
  });

  describe('what it reports', () => {
    it('reports the change it found and keeps checking while the saved Map stays changed', async () => {
      const { result, getStoredUnitChange, lastCheck } = renderWatch();
      await advance(INTERVAL);
      await lastCheck().answer(conflictAt('2'));
      expect(result.current).toEqual(conflictAt('2'));

      await advance(INTERVAL);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(2);
      await lastCheck().answer(conflictAt('3'));
      expect(result.current).toEqual(conflictAt('3'));
    });

    it('keeps a removed saved Map as a null revision', async () => {
      const { result, lastCheck } = renderWatch();
      await advance(INTERVAL);
      await lastCheck().answer({ currentRevision: null });

      expect(result.current).toStrictEqual({ currentRevision: null });
    });

    it('keeps the reported change while the saved revision stays the same', async () => {
      const { result, lastCheck } = renderWatch();
      await advance(INTERVAL);
      await lastCheck().answer(conflictAt('2'));
      const reported = result.current;

      await advance(INTERVAL);
      await lastCheck().answer(conflictAt('2'));
      expect(result.current).toBe(reported);
    });

    it('keeps a known change through a failed check and keeps checking', async () => {
      const { result, getStoredUnitChange, lastCheck } = renderWatch();
      await advance(INTERVAL);
      await lastCheck().answer(conflictAt('2'));

      await advance(INTERVAL);
      await lastCheck().fail();
      expect(result.current).toEqual(conflictAt('2'));

      await advance(INTERVAL);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(3);
    });

    it('clears the change once a check finds the saved Map this Map holds again', async () => {
      const { result, lastCheck } = renderWatch();
      await advance(INTERVAL);
      await lastCheck().answer(conflictAt('2'));

      await advance(INTERVAL);
      await lastCheck().answer(undefined);
      expect(result.current).toBeUndefined();
    });
  });

  describe('when the Map pauses or gets another baseline', () => {
    it('keeps a known change through a pause with the same saved Map and ignores the check it aborted', async () => {
      const { result, getStoredUnitChange, lastCheck, rerender } = renderWatch();
      await advance(INTERVAL);
      await lastCheck().answer(conflictAt('2'));
      await advance(INTERVAL);
      const { signal, answer } = lastCheck();

      rerender({ enabled: false });
      expect(signal.aborted).toBe(true);
      await answer(conflictAt('3'));
      expect(result.current).toEqual(conflictAt('2'));
      await advance(INTERVAL * 3);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(2);

      rerender({ enabled: true });
      expect(result.current).toEqual(conflictAt('2'));
      await advance(INTERVAL - 1);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(2);
      await advance(1);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(3);
    });

    it('forgets the change once the Map holds another saved Map and ignores the late answer for the last one', async () => {
      const { result, getStoredUnitChange, lastCheck, rerender } = renderWatch();
      await advance(INTERVAL);
      await lastCheck().answer(conflictAt('2'));
      await advance(INTERVAL);
      const { signal, answer } = lastCheck();

      rerender({ savedUnit: createDefaultUnit() });
      expect(result.current).toBeUndefined();
      expect(signal.aborted).toBe(true);
      await answer(conflictAt('3'));
      expect(result.current).toBeUndefined();

      await advance(INTERVAL - 1);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(2);
      await advance(1);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(3);
    });

    it('forgets the change found through another repository', async () => {
      const { result, lastCheck, rerender } = renderWatch();
      await advance(INTERVAL);
      await lastCheck().answer(conflictAt('2'));

      const next = createStoredUnitChecks();
      rerender({ getStoredUnitChange: next.getStoredUnitChange });
      expect(result.current).toBeUndefined();

      await advance(INTERVAL);
      expect(next.getStoredUnitChange).toHaveBeenCalledTimes(1);
    });
  });

  describe('on the Map', () => {
    const R1 = '1'.repeat(64);
    const R2 = '2'.repeat(64);
    const loaded = createDefaultUnit();
    const changedElsewhere = withUnitSources(loaded, [
      ...getUnitSources(loaded),
      { id: 'intake', type: 'otlp', supported_telemetry: ['logs'] },
    ]);
    const edited = withUnitSources(loaded, [
      ...getUnitSources(loaded),
      { id: 'edge', type: 'otlp', supported_telemetry: ['metrics'] },
    ]);

    // The real repository and canvas machine. Only the route client is faked.
    const renderMap = () => {
      const stored = { unit: loaded, revision: R1 };
      const failNextGet = { value: false };
      const fetch = jest.fn(async (endpoint: string) => {
        if (endpoint !== 'GET /internal/streams/unit/{id}') {
          throw new Error(`Unexpected request ${endpoint}`);
        }
        if (failNextGet.value) {
          failNextGet.value = false;
          throw new TypeError('Failed to fetch');
        }
        return { ...stored.unit, revision: stored.revision };
      });
      const repository = createUnitRepository({
        streamsRepositoryClient: { fetch } as never,
        unitId: STREAMS_DEFAULT_UNIT_ID,
      });
      const getStoredUnitChange = jest.fn(repository.getStoredUnitChange);
      const { result } = renderHook(
        () => {
          const { changeUnitConnection, reloadUnit } = useCanvasEvents();
          const canWatchSavedUnit = useCanvasCanWatchSavedUnit();
          const savedUnitChange = useSavedUnitWatch({
            getStoredUnitChange,
            savedUnit: useCanvasPersistedUnit(),
            enabled: canWatchSavedUnit,
          });
          return {
            savedUnitChange,
            canWatchSavedUnit,
            hasUnsavedChanges: useCanvasUnitChanges().length > 0,
            changeUnitConnection,
            reloadUnit,
          };
        },
        { wrapper: createMapWrapper(repository) }
      );
      return { result, stored, failNextGet, getStoredUnitChange };
    };

    it('keeps the warning and the held revision through edits and a failed reload, and clears it once a reload loads the saved Map', async () => {
      const { result, stored, failNextGet, getStoredUnitChange } = renderMap();
      await advance(0);
      expect(result.current.canWatchSavedUnit).toBe(true);

      stored.unit = changedElsewhere;
      stored.revision = R2;
      await advance(INTERVAL);
      expect(result.current.savedUnitChange).toEqual({ currentRevision: R2 });

      await advance(INTERVAL / 2);
      act(() => result.current.changeUnitConnection(edited));
      await advance(0);
      expect(result.current.hasUnsavedChanges).toBe(true);
      expect(result.current.savedUnitChange).toEqual({ currentRevision: R2 });
      expect(getStoredUnitChange).toHaveBeenCalledTimes(1);
      await advance(INTERVAL / 2);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(2);
      expect(result.current.savedUnitChange).toEqual({ currentRevision: R2 });

      failNextGet.value = true;
      act(() => {
        result.current.reloadUnit();
      });
      await advance(0);
      expect(result.current.canWatchSavedUnit).toBe(true);
      expect(result.current.hasUnsavedChanges).toBe(true);
      expect(result.current.savedUnitChange).toEqual({ currentRevision: R2 });

      await advance(INTERVAL);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(3);
      expect(result.current.savedUnitChange).toEqual({ currentRevision: R2 });

      act(() => {
        result.current.reloadUnit();
      });
      await advance(0);
      expect(result.current.hasUnsavedChanges).toBe(false);
      expect(result.current.savedUnitChange).toBeUndefined();

      await advance(INTERVAL);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(4);
      expect(result.current.savedUnitChange).toBeUndefined();
    });
  });
});

describe('useSavedUnitWarning', () => {
  interface WarningProps {
    canWatchSavedUnit: boolean;
    isReviewOpen: boolean;
    reviewCheck: UnitReviewCheck;
    refusedConflict?: UnitConflict;
  }

  const UNAVAILABLE: UnitReviewCheck = { status: 'unavailable' };

  const renderWarning = (initialProps: Partial<WarningProps> = {}) => {
    const stored = createStoredUnitChecks();
    const savedUnit = createDefaultUnit();
    let props: WarningProps = {
      canWatchSavedUnit: true,
      isReviewOpen: false,
      reviewCheck: UNAVAILABLE,
      ...initialProps,
    };
    const view = renderHook(
      (warningProps: WarningProps) =>
        useSavedUnitWarning({
          ...warningProps,
          getStoredUnitChange: stored.getStoredUnitChange,
          savedUnit,
        }),
      { initialProps: props }
    );
    const rerender = (next: Partial<WarningProps>) => {
      props = { ...props, ...next };
      view.rerender(props);
    };
    return { ...view, ...stored, rerender };
  };

  it('checks nothing until the Map is idle', async () => {
    const { getStoredUnitChange, rerender } = renderWarning({ canWatchSavedUnit: false });
    await advance(INTERVAL * 3);
    expect(getStoredUnitChange).not.toHaveBeenCalled();

    rerender({ canWatchSavedUnit: true });
    await advance(INTERVAL);
    expect(getStoredUnitChange).toHaveBeenCalledTimes(1);
  });

  it('pauses the checks while the review is open, so the change it falls back on cannot move', async () => {
    const { result, getStoredUnitChange, lastCheck, rerender } = renderWarning();
    await advance(INTERVAL);
    await lastCheck().answer(conflictAt('2'));
    expect(result.current.savedUnitChange).toEqual(conflictAt('2'));
    await advance(INTERVAL);
    const { signal, answer } = lastCheck();

    rerender({ isReviewOpen: true });
    const shown = result.current.reviewConflict;
    expect(shown).toEqual(conflictAt('2'));
    expect(signal.aborted).toBe(true);
    await answer(conflictAt('3'));
    await advance(INTERVAL * 3);
    expect(getStoredUnitChange).toHaveBeenCalledTimes(2);
    expect(result.current.reviewConflict).toBe(shown);

    rerender({ isReviewOpen: false });
    await advance(INTERVAL);
    expect(getStoredUnitChange).toHaveBeenCalledTimes(3);
  });

  it('falls back on the newest change a check found when the review check gives no verdict', async () => {
    const { result, lastCheck, rerender } = renderWarning();
    await advance(INTERVAL);
    await lastCheck().answer(conflictAt('2'));
    await advance(INTERVAL);
    await lastCheck().answer(conflictAt('3'));
    rerender({ isReviewOpen: true });

    expect(result.current.savedUnitChange).toEqual(conflictAt('3'));
    expect(result.current.reviewConflict).toEqual(conflictAt('3'));
  });

  it.each<{ name: string; reviewCheck: UnitReviewCheck }>([
    { name: 'valid', reviewCheck: { status: 'valid', warnings: [] } },
    { name: 'invalid', reviewCheck: { status: 'invalid', errors: ['bad'], warnings: [] } },
  ])(
    'drops the change a check found once a $name verdict finds the saved Map current, also after the review closes',
    async ({ reviewCheck }) => {
      const { result, lastCheck, rerender } = renderWarning();
      await advance(INTERVAL);
      await lastCheck().answer(conflictAt('2'));

      rerender({ isReviewOpen: true, reviewCheck });
      expect(result.current.reviewConflict).toBeUndefined();
      rerender({ isReviewOpen: false, reviewCheck: UNAVAILABLE });

      expect(result.current.savedUnitChange).toBeUndefined();
    }
  );

  it.each<{ name: string; reviewCheck: UnitReviewCheck }>([
    { name: 'unavailable', reviewCheck: UNAVAILABLE },
    { name: 'idle', reviewCheck: { status: 'idle' } },
    { name: 'running', reviewCheck: { status: 'running' } },
    {
      name: 'rejected by the route',
      reviewCheck: { status: 'invalid', errors: ['no'], warnings: [], requestRejected: true },
    },
  ])('keeps the change a check found through a $name review check', async ({ reviewCheck }) => {
    const { result, lastCheck, rerender } = renderWarning();
    await advance(INTERVAL);
    await lastCheck().answer(conflictAt('2'));

    rerender({ isReviewOpen: true, reviewCheck });
    rerender({ isReviewOpen: false, reviewCheck: UNAVAILABLE });

    expect(result.current.savedUnitChange).toEqual(conflictAt('2'));
  });

  it.each<{ name: string; props: Partial<WarningProps> }>([
    {
      name: 'a stale verdict',
      props: { reviewCheck: { status: 'valid', warnings: [], conflict: conflictAt('5') } },
    },
    { name: 'a refused Save', props: { refusedConflict: conflictAt('5') } },
  ])(
    'keeps $name on the Map after the review closes until a check clears it',
    async ({ props }) => {
      const { result, lastCheck, rerender } = renderWarning();

      rerender({ isReviewOpen: true, ...props });
      expect(result.current.savedUnitChange).toEqual(conflictAt('5'));

      rerender({ isReviewOpen: false, reviewCheck: UNAVAILABLE, refusedConflict: undefined });
      expect(result.current.savedUnitChange).toEqual(conflictAt('5'));

      await advance(INTERVAL);
      await lastCheck().answer(undefined);
      expect(result.current.savedUnitChange).toBeUndefined();
    }
  );

  it.each<{ name: string; props: Partial<WarningProps>; expected: UnitConflict | undefined }>([
    {
      name: 'the refusal of a Save from this review first',
      props: {
        refusedConflict: conflictAt('4'),
        reviewCheck: { status: 'valid', warnings: [], conflict: conflictAt('5') },
      },
      expected: conflictAt('4'),
    },
    {
      name: 'a stale verdict over known changes',
      props: { reviewCheck: { status: 'valid', warnings: [], conflict: conflictAt('5') } },
      expected: conflictAt('5'),
    },
    {
      name: 'nothing when a current verdict supersedes known changes',
      props: { reviewCheck: { status: 'valid', warnings: [] } },
      expected: undefined,
    },
    {
      name: 'nothing while the check runs',
      props: { reviewCheck: { status: 'running' } },
      expected: undefined,
    },
    {
      name: 'the known change when local problems keep the check from running',
      props: { reviewCheck: { status: 'idle' } },
      expected: conflictAt('3'),
    },
  ])('asks the review to confirm $name', async ({ props, expected }) => {
    const { result, lastCheck, rerender } = renderWarning();
    await advance(INTERVAL);
    await lastCheck().answer(conflictAt('3'));

    rerender({ isReviewOpen: true, ...props });
    expect(result.current.reviewConflict).toEqual(expected);
  });
});

describe('the saved Map warning around the review', () => {
  const R2 = conflictAt('2');
  const R3 = conflictAt('3');
  const R4 = conflictAt('4');
  const CHANGED_MESSAGE = 'The saved Map has changed. Reload the page and try again.';
  const CURRENT_VERDICT: StreamsUnit.ValidateResponse = { valid: true, diagnostics: [] };

  /** What the canvas machine reports. A Save or load that lands stores another saved unit. */
  interface CanvasProps {
    savedUnit: Unit;
    hasUnsavedChanges: boolean;
    isSaving: boolean;
    isReloading: boolean;
    saveConflict?: UnitConflict;
    saveError?: Error;
  }

  // The hooks of the Map page in its order, with the canvas machine reduced to what it reports.
  const renderReviewedMap = () => {
    const stored = createStoredUnitChecks();
    const saveUnit = jest.fn<boolean, [UnitPersistOptions?]>(() => true);
    const reloadUnit = jest.fn(() => true);
    const validate = jest.fn<
      ReturnType<UnitRepository['validate']>,
      Parameters<UnitRepository['validate']>
    >(async () => CURRENT_VERDICT);
    const request: UnitSaveRequest = { unit: createDefaultUnit(), secrets: {} };
    const onDiagnostics = jest.fn();
    const discardBeforeLeaving = jest.fn(async () => undefined);
    let props: CanvasProps = {
      savedUnit: createDefaultUnit(),
      hasUnsavedChanges: true,
      isSaving: false,
      isReloading: false,
    };
    const { result, rerender } = renderHook(
      ({
        savedUnit,
        hasUnsavedChanges,
        isSaving,
        isReloading,
        saveConflict,
        saveError,
      }: CanvasProps) => {
        const review = useUnitReview({
          saveUnit,
          isSaving,
          hasUnsavedChanges,
          savedUnit,
          saveConflict,
          saveError,
          discardBeforeLeaving,
        });
        const reviewCheck = useUnitReviewCheck({
          enabled: review.isReviewOpen && hasUnsavedChanges,
          request,
          validate,
          onDiagnostics,
        });
        const reload = useUnitReload({
          hasUnsavedChanges,
          isReloading,
          reloadUnit,
          closeReview: review.closeReview,
        });
        const warning = useSavedUnitWarning({
          getStoredUnitChange: stored.getStoredUnitChange,
          savedUnit,
          canWatchSavedUnit: !isSaving && !isReloading,
          isReviewOpen: review.isReviewOpen,
          reviewCheck,
          refusedConflict: review.refusedConflict,
        });
        return { review, reload, ...warning };
      },
      { initialProps: props }
    );
    const update = (next: Partial<CanvasProps>) => {
      props = { ...props, ...next };
      rerender(props);
    };
    // A running Save keeps the last refusal and drops the last error, as the machine does.
    const startSave = (start: () => void) => {
      act(start);
      update({ isSaving: true, saveError: undefined });
    };
    return {
      result,
      ...stored,
      saveUnit,
      reloadUnit,
      validate,
      update,
      openReview: async () => {
        act(() => result.current.review.openReview());
        await advance(0);
      },
      save: () => startSave(() => result.current.review.saveFromReview()),
      saveAnyway: () => {
        const { reviewConflict } = result.current;
        if (reviewConflict === undefined) {
          throw new Error('Expected the review to offer Save anyway');
        }
        startSave(() => result.current.review.saveAnywayFromReview(reviewConflict));
      },
      refuse: (conflict: UnitConflict) =>
        update({ isSaving: false, saveConflict: conflict, saveError: new Error(CHANGED_MESSAGE) }),
      fail: (error: Error) =>
        update({ isSaving: false, saveConflict: undefined, saveError: error }),
      land: () =>
        update({
          savedUnit: createDefaultUnit(),
          hasUnsavedChanges: false,
          isSaving: false,
          saveConflict: undefined,
        }),
    };
  };

  it('drops the change a refused Save found as soon as Save anyway lands, without a check', async () => {
    const map = renderReviewedMap();
    await map.openReview();
    expect(map.result.current.reviewConflict).toBeUndefined();

    map.save();
    map.refuse(R2);
    expect(map.result.current.reviewConflict).toEqual(R2);
    map.saveAnyway();
    map.land();

    expect(map.saveUnit.mock.calls).toEqual([[], [{ confirmedRevision: R2.currentRevision }]]);
    expect(map.result.current.review.isReviewOpen).toBe(false);
    expect(map.result.current.savedUnitChange).toBeUndefined();
    expect(map.getStoredUnitChange).not.toHaveBeenCalled();
  });

  it('drops the change once Save anyway lands after the saved Map changed again', async () => {
    const map = renderReviewedMap();
    await map.openReview();
    map.save();
    map.refuse(R2);
    map.saveAnyway();
    map.refuse(R3);
    expect(map.result.current.reviewConflict).toEqual(R3);
    expect(map.result.current.savedUnitChange).toEqual(R3);

    map.saveAnyway();
    map.land();

    expect(map.saveUnit).toHaveBeenLastCalledWith({ confirmedRevision: R3.currentRevision });
    expect(map.result.current.review.isReviewOpen).toBe(false);
    expect(map.result.current.savedUnitChange).toBeUndefined();
  });

  it('keeps the change a refused Save found on the Map after Cancel', async () => {
    const map = renderReviewedMap();
    await map.openReview();
    map.save();
    map.refuse(R2);
    act(() => map.result.current.review.closeReview());

    expect(map.result.current.review.isReviewOpen).toBe(false);
    expect(map.result.current.savedUnitChange).toEqual(R2);
  });

  it('keeps the change a stale verdict found on the Map after Cancel', async () => {
    const map = renderReviewedMap();
    map.validate.mockResolvedValue({
      ...CURRENT_VERDICT,
      unit_changed: true,
      current_revision: R2.currentRevision,
    });
    await map.openReview();
    expect(map.result.current.reviewConflict).toEqual(R2);
    act(() => map.result.current.review.closeReview());

    expect(map.result.current.savedUnitChange).toEqual(R2);
  });

  it('keeps the change when Save anyway fails, in the review and after Cancel', async () => {
    const map = renderReviewedMap();
    await map.openReview();
    map.save();
    map.refuse(R2);
    map.saveAnyway();
    const rejected = new Error('Distributor unreachable');
    map.fail(rejected);

    expect(map.result.current.review.isReviewOpen).toBe(true);
    expect(map.result.current.review.reviewSaveError).toBe(rejected);
    expect(map.result.current.reviewConflict).toEqual(R2);
    expect(map.result.current.savedUnitChange).toEqual(R2);
    act(() => map.result.current.review.closeReview());
    expect(map.result.current.savedUnitChange).toEqual(R2);
  });

  it('keeps the change when Reload from the review fails', async () => {
    const map = renderReviewedMap();
    await map.openReview();
    map.save();
    map.refuse(R2);
    act(() => map.result.current.reload.requestReload());
    expect(map.result.current.review.isReviewOpen).toBe(false);
    act(() => map.result.current.reload.confirmReload());
    expect(map.reloadUnit).toHaveBeenCalledTimes(1);

    map.update({ isReloading: true, saveError: undefined });
    map.update({ isReloading: false });

    expect(map.result.current.reload.isReloadConfirmOpen).toBe(false);
    expect(map.result.current.savedUnitChange).toEqual(R2);
  });

  it('drops the change once Reload loads the saved Map', async () => {
    const map = renderReviewedMap();
    await map.openReview();
    map.save();
    map.refuse(R2);
    act(() => map.result.current.reload.requestReload());
    act(() => map.result.current.reload.confirmReload());

    map.update({ isReloading: true, saveError: undefined });
    map.update({
      isReloading: false,
      savedUnit: createDefaultUnit(),
      hasUnsavedChanges: false,
      saveConflict: undefined,
    });

    expect(map.result.current.savedUnitChange).toBeUndefined();
  });

  it('warns again when the saved Map changes after Save anyway landed', async () => {
    const map = renderReviewedMap();
    await map.openReview();
    map.save();
    map.refuse(R2);
    map.saveAnyway();
    map.land();

    await advance(INTERVAL);
    expect(map.getStoredUnitChange).toHaveBeenCalledTimes(1);
    await map.lastCheck().answer(R4);
    expect(map.result.current.savedUnitChange).toEqual(R4);
  });

  it.each([
    { name: 'finds the saved Map current', answer: async () => CURRENT_VERDICT },
    {
      name: 'cannot check it',
      answer: async (): Promise<StreamsUnit.ValidateResponse> => {
        throw new TypeError('Failed to fetch');
      },
    },
  ])(
    'offers no Save anyway for the replaced saved Map when the next review $name',
    async ({ answer }) => {
      const map = renderReviewedMap();
      await map.openReview();
      map.save();
      map.refuse(R2);
      map.saveAnyway();
      map.land();

      map.validate.mockImplementation(answer);
      map.update({ hasUnsavedChanges: true });
      await map.openReview();
      expect(map.result.current.reviewConflict).toBeUndefined();
      map.save();
      expect(map.saveUnit).toHaveBeenLastCalledWith();
    }
  );

  it('asks for no Save anyway once a check finds the saved Map the refused Save found changed back', async () => {
    const map = renderReviewedMap();
    await map.openReview();
    map.save();
    map.refuse(R2);
    act(() => map.result.current.review.closeReview());
    await advance(INTERVAL);
    await map.lastCheck().answer(undefined);
    expect(map.result.current.savedUnitChange).toBeUndefined();

    map.validate.mockImplementation(async () => {
      throw new TypeError('Failed to fetch');
    });
    await map.openReview();

    expect(map.result.current.reviewConflict).toBeUndefined();
    map.save();
    expect(map.saveUnit).toHaveBeenLastCalledWith();
  });

  it('offers Save anyway for the change a check found after a refusal, when the next review cannot check', async () => {
    const map = renderReviewedMap();
    await map.openReview();
    map.save();
    map.refuse(R2);
    act(() => map.result.current.review.closeReview());
    await advance(INTERVAL);
    await map.lastCheck().answer(R3);

    map.validate.mockImplementation(async () => {
      throw new TypeError('Failed to fetch');
    });
    await map.openReview();

    expect(map.result.current.reviewConflict).toEqual(R3);
    map.saveAnyway();
    expect(map.saveUnit).toHaveBeenLastCalledWith({ confirmedRevision: R3.currentRevision });
  });

  it('drops the change a check found once the review confirms the saved Map and Cancel closes it', async () => {
    const map = renderReviewedMap();
    await advance(INTERVAL);
    await map.lastCheck().answer(R2);
    expect(map.result.current.savedUnitChange).toEqual(R2);

    await map.openReview();
    expect(map.result.current.reviewConflict).toBeUndefined();
    act(() => map.result.current.review.closeReview());

    expect(map.result.current.savedUnitChange).toBeUndefined();
  });

  it('keeps the change a refusal found through an older verdict and drops it once a later review confirms the saved Map', async () => {
    const map = renderReviewedMap();
    await map.openReview();
    map.save();
    map.refuse(R2);
    expect(map.result.current.reviewConflict).toEqual(R2);
    act(() => map.result.current.review.closeReview());
    expect(map.result.current.savedUnitChange).toEqual(R2);

    await map.openReview();
    expect(map.result.current.reviewConflict).toBeUndefined();
    act(() => map.result.current.review.closeReview());
    expect(map.result.current.savedUnitChange).toBeUndefined();
  });

  it('keeps the change a check found when the next review cannot check or is cancelled first', async () => {
    const map = renderReviewedMap();
    await advance(INTERVAL);
    await map.lastCheck().answer(R2);

    let release: (response: StreamsUnit.ValidateResponse) => void = () => {};
    map.validate.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    await map.openReview();
    expect(map.result.current.reviewConflict).toBeUndefined();
    act(() => map.result.current.review.closeReview());
    await act(async () => release(CURRENT_VERDICT));
    expect(map.result.current.savedUnitChange).toEqual(R2);

    map.validate.mockImplementation(async () => {
      throw new TypeError('Failed to fetch');
    });
    await map.openReview();
    expect(map.result.current.reviewConflict).toEqual(R2);
    act(() => map.result.current.review.closeReview());
    expect(map.result.current.savedUnitChange).toEqual(R2);
  });

  describe('on the Map', () => {
    const R1 = '1'.repeat(64);
    const loaded = createDefaultUnit();
    const edited = withUnitSources(loaded, [
      ...getUnitSources(loaded),
      { id: 'edge', type: 'otlp', supported_telemetry: ['metrics'] },
    ]);
    const unitChangedError = ({ currentRevision }: UnitConflict) =>
      Object.assign(new Error(CHANGED_MESSAGE), {
        name: 'HttpFetchError',
        request: {},
        body: {
          statusCode: 409,
          error: 'Conflict',
          message: CHANGED_MESSAGE,
          attributes: { data: { code: UNIT_CHANGED_CODE, current_revision: currentRevision } },
        },
      });

    // The real repository, canvas machine and review. Only the route client is faked.
    const renderMapWithReview = () => {
      const stored: { revision: StreamsUnit.Revision } = { revision: R1 };
      const failNextGet = { value: false };
      const validation: { answer: () => StreamsUnit.ValidateResponse } = {
        answer: () => CURRENT_VERDICT,
      };
      const answerPut = jest.fn<
        Promise<{ acknowledged: true; revision: StreamsUnit.Revision }>,
        []
      >();
      const fetch = jest.fn(async (endpoint: string) => {
        switch (endpoint) {
          case 'GET /internal/streams/unit/{id}':
            if (failNextGet.value) {
              failNextGet.value = false;
              throw new TypeError('Failed to fetch');
            }
            return { ...loaded, revision: stored.revision };
          case 'POST /internal/streams/unit/{id}/_validate':
            return validation.answer();
          case 'PUT /internal/streams/unit/{id}':
            return answerPut();
          default:
            throw new Error(`Unexpected request ${endpoint}`);
        }
      });
      const repository = createUnitRepository({
        streamsRepositoryClient: { fetch } as never,
        unitId: STREAMS_DEFAULT_UNIT_ID,
      });
      const getStoredUnitChange = jest.fn(repository.getStoredUnitChange);
      const { result } = renderHook(
        () => {
          const { changeUnitConnection, saveUnit, reloadUnit, markCheckDiagnostics } =
            useCanvasEvents();
          const savedUnit = useCanvasPersistedUnit();
          const isSaving = useCanvasIsSaving();
          const hasUnsavedChanges = useCanvasUnitChanges().length > 0;
          const saveConflict = useCanvasSaveConflict();
          const saveError = useCanvasSaveError();
          const canWatchSavedUnit = useCanvasCanWatchSavedUnit();
          const request = useCanvasUnitSaveRequest();
          const review = useUnitReview({
            saveUnit,
            isSaving,
            hasUnsavedChanges,
            savedUnit,
            saveConflict,
            saveError,
            discardBeforeLeaving: async () => undefined,
          });
          const reviewCheck = useUnitReviewCheck({
            enabled: review.isReviewOpen && hasUnsavedChanges,
            request,
            validate: repository.validate,
            onDiagnostics: markCheckDiagnostics,
          });
          const { savedUnitChange, reviewConflict } = useSavedUnitWarning({
            getStoredUnitChange,
            savedUnit,
            canWatchSavedUnit,
            isReviewOpen: review.isReviewOpen,
            reviewCheck,
            refusedConflict: review.refusedConflict,
          });
          return {
            review,
            reviewConflict,
            savedUnitChange,
            hasUnsavedChanges,
            changeUnitConnection,
            reloadUnit,
          };
        },
        { wrapper: createMapWrapper(repository) }
      );
      const openReviewOnEdit = async () => {
        await advance(0);
        act(() => result.current.changeUnitConnection(edited));
        act(() => result.current.review.openReview());
        await advance(0);
        expect(result.current.reviewConflict).toBeUndefined();
      };
      const saveRefused = async (conflict: UnitConflict) => {
        stored.revision = conflict.currentRevision;
        answerPut.mockRejectedValueOnce(unitChangedError(conflict));
        act(() => result.current.review.saveFromReview());
        await advance(0);
        expect(result.current.reviewConflict).toEqual(conflict);
      };
      return {
        result,
        stored,
        failNextGet,
        validation,
        answerPut,
        getStoredUnitChange,
        openReviewOnEdit,
        saveRefused,
      };
    };

    it('drops the warning as soon as Save anyway lands and warns again when the saved Map changes later', async () => {
      const { result, stored, answerPut, getStoredUnitChange, openReviewOnEdit, saveRefused } =
        renderMapWithReview();
      await openReviewOnEdit();
      await saveRefused(R2);

      answerPut.mockImplementationOnce(async () => {
        stored.revision = R3.currentRevision;
        return { acknowledged: true, revision: R3.currentRevision };
      });
      act(() => result.current.review.saveAnywayFromReview(R2));
      await advance(0);

      expect(answerPut).toHaveBeenCalledTimes(2);
      expect(result.current.review.isReviewOpen).toBe(false);
      expect(result.current.hasUnsavedChanges).toBe(false);
      expect(result.current.savedUnitChange).toBeUndefined();
      expect(getStoredUnitChange).not.toHaveBeenCalled();

      await advance(INTERVAL);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(1);
      expect(result.current.savedUnitChange).toBeUndefined();

      stored.revision = R4.currentRevision;
      await advance(INTERVAL);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(2);
      expect(result.current.savedUnitChange).toEqual(R4);
    });

    const cannotCheck = (validation: { answer: () => StreamsUnit.ValidateResponse }) => {
      validation.answer = () => {
        throw new TypeError('Failed to fetch');
      };
    };

    it('asks for an ordinary Save when a check confirms the saved Map the refused Save found changed back', async () => {
      const { result, stored, validation, getStoredUnitChange, openReviewOnEdit, saveRefused } =
        renderMapWithReview();
      await openReviewOnEdit();
      await saveRefused(R2);
      act(() => result.current.review.closeReview());
      expect(result.current.savedUnitChange).toEqual(R2);

      stored.revision = R1;
      await advance(INTERVAL);
      expect(getStoredUnitChange).toHaveBeenCalledTimes(1);
      expect(result.current.savedUnitChange).toBeUndefined();

      cannotCheck(validation);
      act(() => result.current.review.openReview());
      await advance(0);
      expect(result.current.reviewConflict).toBeUndefined();
      expect(result.current.savedUnitChange).toBeUndefined();
    });

    it('asks for Save anyway on the change a check found after the refusal', async () => {
      const { result, stored, validation, openReviewOnEdit, saveRefused } = renderMapWithReview();
      await openReviewOnEdit();
      await saveRefused(R2);
      act(() => result.current.review.closeReview());

      stored.revision = R3.currentRevision;
      await advance(INTERVAL);
      expect(result.current.savedUnitChange).toEqual(R3);

      cannotCheck(validation);
      act(() => result.current.review.openReview());
      await advance(0);
      expect(result.current.reviewConflict).toEqual(R3);
    });

    it('drops the change a check found once the review confirms the saved Map and Cancel closes it', async () => {
      const { result, stored, openReviewOnEdit } = renderMapWithReview();
      await advance(0);
      stored.revision = R2.currentRevision;
      await advance(INTERVAL);
      expect(result.current.savedUnitChange).toEqual(R2);

      await openReviewOnEdit();
      act(() => result.current.review.closeReview());

      expect(result.current.savedUnitChange).toBeUndefined();
    });

    it('keeps a refusal and the draft through Cancel and a failed reload, and drops it once a reload loads the saved Map', async () => {
      const { result, failNextGet, openReviewOnEdit, saveRefused } = renderMapWithReview();
      await openReviewOnEdit();
      await saveRefused(R2);
      act(() => result.current.review.closeReview());
      expect(result.current.savedUnitChange).toEqual(R2);

      failNextGet.value = true;
      act(() => {
        result.current.reloadUnit();
      });
      await advance(0);
      expect(result.current.hasUnsavedChanges).toBe(true);
      expect(result.current.savedUnitChange).toEqual(R2);

      act(() => {
        result.current.reloadUnit();
      });
      await advance(0);
      expect(result.current.hasUnsavedChanges).toBe(false);
      expect(result.current.savedUnitChange).toBeUndefined();
    });
  });
});

describe('isSavedUnitReloadBusy', () => {
  const IDLE = {
    isUnitBusy: false,
    canWatchSavedUnit: true,
    readOnly: false,
    hasRoutingOrProcessingFlyout: false,
  };

  it.each([
    { name: 'offers Reload on an idle Map', input: IDLE, expected: false },
    {
      name: 'holds Reload while the Map saves, discards or creates a component',
      input: { ...IDLE, isUnitBusy: true },
      expected: true,
    },
    {
      name: 'holds Reload while the Map reloads or resyncs',
      input: { ...IDLE, canWatchSavedUnit: false },
      expected: true,
    },
    {
      name: 'holds Reload while a routing or processing flyout can hold unapplied edits',
      input: { ...IDLE, hasRoutingOrProcessingFlyout: true },
      expected: true,
    },
    {
      name: 'offers Reload with a flyout open on a read-only Map',
      input: { ...IDLE, readOnly: true, hasRoutingOrProcessingFlyout: true },
      expected: false,
    },
  ])('$name', ({ input, expected }) => {
    expect(isSavedUnitReloadBusy(input)).toBe(expected);
  });
});
