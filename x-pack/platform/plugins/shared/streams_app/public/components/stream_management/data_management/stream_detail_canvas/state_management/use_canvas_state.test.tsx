/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import type { TimeState } from '@kbn/es-query';
import { EMPTY } from 'rxjs';
import { coreMock } from '@kbn/core/public/mocks';
import { createKbnUrlStateStorage } from '@kbn/kibana-utils-browser';
import { createStreamsRepositoryClient } from '@kbn/streams-plugin/public/api';
import { STREAMS_DEFAULT_UNIT_ID, UNIT_CHANGED_CODE } from '@kbn/streams-plugin/common';
import { createDefaultUnit, type Unit } from '../../../../../services/unit_repository';
import {
  getUnitDestinations,
  withUnitDestinations,
} from '../../../../streams_layout/destinations/destination_models';
import {
  CanvasStateContextProvider,
  useCanvasCanWatchSavedUnit,
  useCanvasEvents,
  useCanvasIsReloading,
  useCanvasIsSaving,
  useCanvasSaveConflict,
} from './use_canvas_state';

const timeState: TimeState = {
  timeRange: { from: 'now-15m', to: 'now' },
  asAbsoluteTimeRange: {
    from: '2026-01-01T00:00:00.000Z',
    to: '2026-01-01T00:15:00.000Z',
    mode: 'absolute',
  },
  start: Date.parse('2026-01-01T00:00:00.000Z'),
  end: Date.parse('2026-01-01T00:15:00.000Z'),
};

const R2 = '2'.repeat(64);
const saved = createDefaultUnit();
const edited = withUnitDestinations(saved, [
  ...getUnitDestinations(saved),
  { id: 'archive', type: 'elasticsearch', supported_telemetry: ['logs'] },
]);

const conflictError = () =>
  Object.assign(new Error('Conflict'), {
    name: 'HttpFetchError',
    request: {},
    body: {
      statusCode: 409,
      error: 'Conflict',
      message: 'The saved Map has changed. Reload the page and try again.',
      attributes: { data: { code: UNIT_CHANGED_CODE, current_revision: R2 } },
    },
  });

const renderCanvasState = () => {
  const core = coreMock.createStart();
  core.http.fetch.mockResolvedValue({ destinations: {} });
  const load = jest.fn(async (): Promise<Unit> => saved);
  const persist = jest.fn(async (unit: Unit) => unit);
  const wrapper = ({ children }: React.PropsWithChildren) => (
    <CanvasStateContextProvider
      core={core}
      urlStateStorageContainer={createKbnUrlStateStorage({
        history: createMemoryHistory(),
        useHash: false,
      })}
      apiKeyGenerationDeps={{
        streamsRepositoryClient: createStreamsRepositoryClient(core),
        unitId: STREAMS_DEFAULT_UNIT_ID,
      }}
      timeState={timeState}
      timeState$={EMPTY}
      loadUnitDefinition={load}
      persistUnitDefinition={persist}
    >
      {children}
    </CanvasStateContextProvider>
  );
  const view = renderHook(
    () => ({
      events: useCanvasEvents(),
      canWatch: useCanvasCanWatchSavedUnit(),
      conflict: useCanvasSaveConflict(),
      isReloading: useCanvasIsReloading(),
      isSaving: useCanvasIsSaving(),
    }),
    { wrapper }
  );
  return { ...view, load, persist };
};

describe('useCanvasEvents', () => {
  it('sends a confirmed revision only with a Save that names one', async () => {
    const { result, persist } = renderCanvasState();
    await waitFor(() => expect(result.current.canWatch).toBe(true));
    persist.mockRejectedValueOnce(conflictError());

    act(() => result.current.events.changeUnitConnection(edited));
    let started = false;
    act(() => {
      started = result.current.events.saveUnit();
    });

    expect(started).toBe(true);
    await waitFor(() => expect(result.current.conflict).toEqual({ currentRevision: R2 }));
    expect(result.current.canWatch).toBe(true);
    expect(persist.mock.calls).toEqual([[edited, undefined]]);
    expect(persist.mock.calls[0]).toHaveLength(2);

    act(() => {
      result.current.events.saveUnit({ confirmedRevision: R2 });
    });
    await waitFor(() => expect(result.current.isSaving).toBe(false));

    expect(persist.mock.calls[1]).toEqual([edited, undefined, { confirmedRevision: R2 }]);
    expect(result.current.conflict).toBeUndefined();
  });

  it('reports a reload apart from a Save and stops watching while it runs', async () => {
    const { result, load } = renderCanvasState();
    await waitFor(() => expect(result.current.canWatch).toBe(true));
    let finishLoad: (unit: Unit) => void = () => undefined;
    load.mockImplementationOnce(
      () =>
        new Promise<Unit>((resolve) => {
          finishLoad = resolve;
        })
    );

    let started = false;
    act(() => {
      started = result.current.events.reloadUnit();
    });

    expect(started).toBe(true);
    expect(result.current.isReloading).toBe(true);
    expect(result.current.isSaving).toBe(false);
    expect(result.current.canWatch).toBe(false);

    act(() => finishLoad(saved));
    await waitFor(() => expect(result.current.isReloading).toBe(false));
    expect(result.current.canWatch).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
