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
import {
  isSavedUnitReloadBusy,
  useSavedUnitWarning,
  useSavedUnitWatch,
} from './use_saved_unit_watch';
import { useUnitReview } from './use_unit_review';
import { useUnitReviewCheck } from './use_unit_review_check';

const INTERVAL = SAVED_UNIT_POLL_INTERVAL_MS;
const conflictAt = (digit: string): UnitConflict => ({ currentRevision: digit.repeat(64) });

interface StoredUnitCheck {
  signal: AbortSignal;
  answer: (conflict: UnitConflict | undefined) => Promise<void>;
  fail: () => Promise<void>;
}

// Simulate requests that can finish after cancellation.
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

const renderWatch = () => {
  const stored = createStoredUnitChecks();
  const view = renderHook(
    (savedUnit: Unit) =>
      useSavedUnitWatch({
        savedUnit,
        enabled: true,
        getStoredUnitChange: stored.getStoredUnitChange,
      }),
    { initialProps: createDefaultUnit() }
  );
  return { ...view, ...stored };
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
  it('polls once per interval without overlapping requests', async () => {
    const { getStoredUnitChange, lastCheck } = renderWatch();
    expect(getStoredUnitChange).not.toHaveBeenCalled();

    await advance(INTERVAL - 1);
    expect(getStoredUnitChange).not.toHaveBeenCalled();
    await advance(1);
    expect(getStoredUnitChange).toHaveBeenCalledTimes(1);

    await advance(INTERVAL * 3);
    expect(getStoredUnitChange).toHaveBeenCalledTimes(1);

    await lastCheck().answer(undefined);
    await advance(INTERVAL);
    expect(getStoredUnitChange).toHaveBeenCalledTimes(2);
  });

  it('ignores late responses while hidden and checks immediately on return', async () => {
    const { result, getStoredUnitChange, lastCheck } = renderWatch();
    await advance(INTERVAL);
    const { signal, answer } = lastCheck();

    await changeVisibility('hidden');
    expect(signal.aborted).toBe(true);
    await answer(conflictAt('2'));
    await advance(INTERVAL * 3);
    expect(result.current).toBeUndefined();
    expect(getStoredUnitChange).toHaveBeenCalledTimes(1);
    await changeVisibility('visible');
    await advance(0);
    expect(getStoredUnitChange).toHaveBeenCalledTimes(2);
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

  it('ignores a poll started before a new baseline was loaded', async () => {
    const { result, getStoredUnitChange, lastCheck, rerender } = renderWatch();
    await advance(INTERVAL);
    await lastCheck().answer(conflictAt('2'));
    await advance(INTERVAL);
    const { signal, answer } = lastCheck();

    rerender(createDefaultUnit());
    expect(result.current).toBeUndefined();
    expect(signal.aborted).toBe(true);
    await answer(conflictAt('3'));
    expect(result.current).toBeUndefined();

    await advance(INTERVAL - 1);
    expect(getStoredUnitChange).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(getStoredUnitChange).toHaveBeenCalledTimes(3);
  });
});

describe('the saved Map warning around the review', () => {
  const R2 = conflictAt('2');
  const R3 = conflictAt('3');
  const R4 = conflictAt('4');
  const CHANGED_MESSAGE = 'The saved Map has changed. Reload the page and try again.';
  const CURRENT_VERDICT: StreamsUnit.ValidateResponse = { valid: true, diagnostics: [] };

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

  it('keeps the reviewed revision until the review closes and polling resumes', async () => {
    const { result, stored, validation, getStoredUnitChange } = renderMapWithReview();
    await advance(0);
    act(() => result.current.changeUnitConnection(edited));
    validation.answer = () => ({
      ...CURRENT_VERDICT,
      unit_changed: true,
      current_revision: R2.currentRevision,
    });
    act(() => result.current.review.openReview());
    await advance(0);
    expect(result.current.reviewConflict).toEqual(R2);
    stored.revision = R3.currentRevision;
    await advance(INTERVAL * 2);
    expect(getStoredUnitChange).not.toHaveBeenCalled();
    act(() => result.current.review.closeReview());
    expect(result.current.savedUnitChange).toEqual(R2);
    await advance(INTERVAL);
    expect(result.current.savedUnitChange).toEqual(R3);
  });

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

  it.each([
    { revision: R1, conflict: undefined },
    { revision: R3.currentRevision, conflict: R3 },
  ])(
    'uses the latest poll after a refusal if review validation fails ($revision)',
    async ({ revision, conflict }) => {
      const { result, stored, validation, openReviewOnEdit, saveRefused } = renderMapWithReview();
      await openReviewOnEdit();
      await saveRefused(R2);
      act(() => result.current.review.closeReview());
      stored.revision = revision;
      await advance(INTERVAL);
      expect(result.current.savedUnitChange).toEqual(conflict);
      cannotCheck(validation);
      act(() => result.current.review.openReview());
      await advance(0);
      expect(result.current.reviewConflict).toEqual(conflict);
    }
  );

  it('clears a stale warning when review confirms the current revision', async () => {
    const { result, stored, openReviewOnEdit } = renderMapWithReview();
    await advance(0);
    stored.revision = R2.currentRevision;
    await advance(INTERVAL);
    expect(result.current.savedUnitChange).toEqual(R2);

    await openReviewOnEdit();
    act(() => result.current.review.closeReview());

    expect(result.current.savedUnitChange).toBeUndefined();
  });

  it('preserves the conflict and draft until reload succeeds', async () => {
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

describe('isSavedUnitReloadBusy', () => {
  const IDLE = {
    isUnitBusy: false,
    canWatchSavedUnit: true,
    readOnly: false,
    hasRoutingOrProcessingFlyout: false,
  };
  it('protects unapplied flyout edits only on editable Maps', () => {
    const open = { ...IDLE, hasRoutingOrProcessingFlyout: true };
    expect(isSavedUnitReloadBusy(open)).toBe(true);
    expect(isSavedUnitReloadBusy({ ...open, readOnly: true })).toBe(false);
  });
});
