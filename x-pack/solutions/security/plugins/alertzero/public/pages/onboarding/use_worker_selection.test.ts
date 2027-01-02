/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import {
  SYSTEM_SECURITY_WORKER_CATALOG,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
  SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID,
  SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID,
  type WorkerBlockingReason,
} from '@kbn/alertzero-common';
import { useWorkers } from '../../hooks/use_workers_api';
import { useWorkerSelection } from './use_worker_selection';

jest.mock('../../hooks/use_workers_api');

const mockUseWorkers = useWorkers as jest.Mock;

const respondWith = (
  ids: string[],
  {
    blockingReasons = [],
    canModifyWorkers,
  }: { blockingReasons?: WorkerBlockingReason[]; canModifyWorkers?: boolean } = {}
) =>
  mockUseWorkers.mockReturnValue({
    data: {
      workers: ids.map((id) => ({ id, enabled: true, settings: {}, blockingReasons })),
      canModifyWorkers,
    },
  });

const COVERAGE = SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID;

/** Every worker, with the given reasons on the ones named. */
const respondWithBlocked = (blocked: Partial<Record<string, WorkerBlockingReason[]>>) =>
  mockUseWorkers.mockReturnValue({
    data: {
      workers: SYSTEM_SECURITY_WORKER_CATALOG.map(({ id }) => ({
        id,
        enabled: true,
        settings: {},
        blockingReasons: blocked[id] ?? [],
      })),
    },
  });

const ALL_IDS = SYSTEM_SECURITY_WORKER_CATALOG.map(({ id }) => id);

describe('useWorkerSelection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    respondWith(ALL_IDS);
  });

  it('exposes every catalog worker the server returns, all enabled by default', () => {
    const { result } = renderHook(() => useWorkerSelection());
    expect(result.current.availableWorkerIds).toEqual(ALL_IDS);
    expect(result.current.enabledCount).toBe(ALL_IDS.length);
  });

  it('omits catalog workers missing from the server response', () => {
    respondWith([SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID]);
    const { result } = renderHook(() => useWorkerSelection());
    expect(result.current.availableWorkerIds).toEqual([
      SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID,
    ]);
    expect(result.current.enabledCount).toBe(1);
  });

  it('ignores server workers that are not in the catalog', () => {
    respondWith([SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID, 'not-in-catalog']);
    const { result } = renderHook(() => useWorkerSelection());
    expect(result.current.availableWorkerIds).toEqual([
      SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID,
    ]);
  });

  it('returns no workers while the server response is not available', () => {
    mockUseWorkers.mockReturnValue({ data: undefined });
    const { result } = renderHook(() => useWorkerSelection());
    expect(result.current.workers).toEqual([]);
    expect(result.current.enabledCount).toBe(0);
  });

  it('reports a missing model when the Workers are blocked by no_model', () => {
    respondWith(ALL_IDS, { blockingReasons: ['no_model'] });
    const { result } = renderHook(() => useWorkerSelection());
    expect(result.current.isModelMissing).toBe(true);
  });

  it('does not report a missing model when nothing blocks the Workers', () => {
    const { result } = renderHook(() => useWorkerSelection());
    expect(result.current.isModelMissing).toBe(false);
  });

  it('does not report a missing model to a user who cannot change Workers', () => {
    respondWith(ALL_IDS, { blockingReasons: ['no_model'], canModifyWorkers: false });
    const { result } = renderHook(() => useWorkerSelection());
    expect(result.current.isModelMissing).toBe(false);
  });

  it('does not report a missing model while the server response is not available', () => {
    mockUseWorkers.mockReturnValue({ data: undefined });
    const { result } = renderHook(() => useWorkerSelection());
    expect(result.current.isModelMissing).toBe(false);
  });

  it('toggles a worker off and back on', () => {
    const { result } = renderHook(() => useWorkerSelection());
    act(() => result.current.toggleWorker(SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID, false));
    expect(result.current.workerEnabled[SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID]).toBe(
      false
    );
    expect(result.current.enabledCount).toBe(ALL_IDS.length - 1);

    act(() => result.current.toggleWorker(SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID, true));
    expect(result.current.enabledCount).toBe(ALL_IDS.length);
  });

  it('refuses to turn off the last enabled worker', () => {
    respondWith([
      SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID,
      SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID,
    ]);
    const { result } = renderHook(() => useWorkerSelection());
    act(() => result.current.toggleWorker(SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID, false));
    act(() => result.current.toggleWorker(SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID, false));
    expect(result.current.enabledCount).toBe(1);
    expect(result.current.workerEnabled[SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID]).toBe(
      true
    );
  });

  describe('with a Worker blocked by a dependency', () => {
    it.each([['context_engine_disabled'], ['elastic_defend_missing']] as const)(
      'turns it off without a missing-model state (%s)',
      (reason) => {
        respondWithBlocked({ [COVERAGE]: [reason] });
        const { result } = renderHook(() => useWorkerSelection());
        expect(result.current.workerEnabled[COVERAGE]).toBe(false);
        expect(result.current.enabledCount).toBe(ALL_IDS.length - 1);
        // Only no_model locks the list, so the other Workers stay usable.
        expect(result.current.isModelMissing).toBe(false);
        act(() =>
          result.current.toggleWorker(SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID, false)
        );
        expect(result.current.enabledCount).toBe(ALL_IDS.length - 2);
        // The blocked Worker can't be switched on.
        act(() => result.current.toggleWorker(COVERAGE, true));
        expect(result.current.workerEnabled[COVERAGE]).toBe(false);
      }
    );

    it('reports a missing model only for no_model, next to a dependency block', () => {
      respondWithBlocked({ [COVERAGE]: ['no_model', 'context_engine_disabled'] });
      const { result } = renderHook(() => useWorkerSelection());
      expect(result.current.isModelMissing).toBe(true);
    });

    it('derives the value from the list that arrives after the first render', () => {
      mockUseWorkers.mockReturnValue({ data: undefined });
      const { result, rerender } = renderHook(() => useWorkerSelection());
      expect(result.current.enabledCount).toBe(0);

      respondWithBlocked({ [COVERAGE]: ['context_engine_disabled'] });
      rerender();
      expect(result.current.workerEnabled[COVERAGE]).toBe(false);
      expect(result.current.enabledCount).toBe(ALL_IDS.length - 1);
    });

    it('follows the list as a dependency goes missing and comes back, keeping the user choice', () => {
      respondWithBlocked({});
      const { result, rerender } = renderHook(() => useWorkerSelection());
      expect(result.current.workerEnabled[COVERAGE]).toBe(true);

      respondWithBlocked({ [COVERAGE]: ['context_engine_disabled'] });
      rerender();
      expect(result.current.workerEnabled[COVERAGE]).toBe(false);

      // Unblocked and untouched: back to the default On.
      respondWithBlocked({});
      rerender();
      expect(result.current.workerEnabled[COVERAGE]).toBe(true);

      // Unblocked after the user switched it off: stays Off.
      act(() => result.current.toggleWorker(COVERAGE, false));
      respondWithBlocked({ [COVERAGE]: ['context_engine_disabled'] });
      rerender();
      respondWithBlocked({});
      rerender();
      expect(result.current.workerEnabled[COVERAGE]).toBe(false);
    });
  });
});
