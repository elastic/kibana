/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { StrictMode } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import { EMPTY } from 'rxjs';
import { coreMock } from '@kbn/core/public/mocks';
import { createKbnUrlStateStorage } from '@kbn/kibana-utils-plugin/public';
import { createStreamsRepositoryClient } from '@kbn/streams-plugin/public/api';
import { STREAMS_DEFAULT_UNIT_ID } from '@kbn/streams-plugin/common';
import { createDefaultUnit, type Unit } from '../../../../../services/unit_repository';
import {
  CanvasStateContextProvider,
  useCanvasDraftKeyHeartbeat,
  useCanvasEvents,
} from './use_canvas_state';

const RELEASE_PATH = '/internal/streams/unit/default/draft_api_keys/release';
const HEARTBEAT_PATH = '/internal/streams/unit/default/draft_api_keys/heartbeat';

const renderCanvas = async (persistUnitDefinition = async (unit: Unit) => unit) => {
  const core = coreMock.createStart();
  const trackedSourceKeyIds: string[] = [];
  core.http.fetch.mockImplementation(async (path) =>
    (typeof path === 'string' ? path : path.path) === HEARTBEAT_PATH
      ? { renewed: [...trackedSourceKeyIds] }
      : { destinations: {} }
  );
  const deps = {
    streamsRepositoryClient: createStreamsRepositoryClient(core),
    unitId: STREAMS_DEFAULT_UNIT_ID,
  };
  const urlStateStorageContainer = createKbnUrlStateStorage({
    history: createMemoryHistory(),
    useHash: false,
  });
  let canvas: ReturnType<typeof useCanvasEvents>['service'] | undefined;
  const Controls = () => {
    canvas = useCanvasEvents().service;
    return null;
  };
  const Heartbeat = () => {
    useCanvasDraftKeyHeartbeat(deps);
    return null;
  };
  const withProvider = (showHeartbeat: boolean) => (
    <CanvasStateContextProvider
      core={core}
      urlStateStorageContainer={urlStateStorageContainer}
      apiKeyGenerationDeps={deps}
      timeState={{
        timeRange: { from: 'now-15m', to: 'now' },
        asAbsoluteTimeRange: {
          from: '2026-01-01T00:00:00.000Z',
          to: '2026-01-01T00:15:00.000Z',
          mode: 'absolute',
        },
        start: Date.parse('2026-01-01T00:00:00.000Z'),
        end: Date.parse('2026-01-01T00:15:00.000Z'),
      }}
      timeState$={EMPTY}
      loadSourceEnvironment={async () => ({})}
      loadUnitDefinition={async () => createDefaultUnit()}
      persistUnitDefinition={persistUnitDefinition}
    >
      <Controls />
      <StrictMode>{showHeartbeat && <Heartbeat />}</StrictMode>
    </CanvasStateContextProvider>
  );
  const view = render(withProvider(false));
  if (!canvas) {
    throw new Error('Canvas actor did not mount.');
  }
  const service = canvas;
  await waitFor(() =>
    expect(service.getSnapshot().matches({ ready: { unit: 'ready' } })).toBe(true)
  );
  const recordKey = (apiKeyId: string) => {
    trackedSourceKeyIds.push(apiKeyId);
    act(() => {
      service.send({ type: 'source.draftKeyRequested', sourceId: 'source' });
      service.send({
        type: 'source.draftKeyReceived',
        sourceId: 'source',
        apiKeyId,
      });
    });
  };
  return {
    canvas: service,
    recordKey,
    mountHeartbeat: () => view.rerender(withProvider(true)),
    unmount: view.unmount,
    releaseCalls: () =>
      core.http.fetch.mock.calls.filter(
        ([path]) => (typeof path === 'string' ? path : path.path) === RELEASE_PATH
      ),
    http: core.http.fetch,
  };
};

const releaseOptions = (apiKeyIds: string[]) =>
  expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({ apiKeyIds }),
    signal: null,
    keepalive: true,
  });

it('renews tracked source keys and releases the latest keys when leaving the Map', async () => {
  const { http, mountHeartbeat, recordKey, releaseCalls, unmount } = await renderCanvas();
  recordKey('source-key-a');
  mountHeartbeat();
  await waitFor(() => {
    expect(http).toHaveBeenCalledWith(
      HEARTBEAT_PATH,
      expect.objectContaining({
        body: JSON.stringify({ apiKeyIds: ['source-key-a'] }),
      })
    );
  });
  expect(releaseCalls()).toEqual([]);

  recordKey('source-key-b');
  await act(async () => {});
  expect(releaseCalls()).toEqual([]);

  unmount();
  await waitFor(() => {
    expect(releaseCalls()).toEqual([
      [RELEASE_PATH, releaseOptions(['source-key-a', 'source-key-b'])],
    ]);
  });
});

it('releases keys on pagehide, unless the browser is preserving the Map in its back-forward cache', async () => {
  const { mountHeartbeat, recordKey, releaseCalls } = await renderCanvas();
  recordKey('source-key');
  mountHeartbeat();
  const pagehide = (persisted: boolean) => {
    window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted }));
  };

  pagehide(true);
  expect(releaseCalls()).toEqual([]);

  pagehide(false);
  expect(releaseCalls()).toEqual([[RELEASE_PATH, releaseOptions(['source-key'])]]);
});

it('leaves draft source keys available for an in-flight Map save on exit', async () => {
  const { canvas, mountHeartbeat, recordKey, releaseCalls, unmount } = await renderCanvas(
    () => new Promise(() => {})
  );
  recordKey('source-key');
  mountHeartbeat();
  const base = canvas.getSnapshot().context.unit;
  act(() => {
    canvas.send({
      type: 'unit.stage',
      unitDefinition: {
        ...base,
        unit: {
          ...base.unit,
          sources: [
            ...base.unit.sources,
            { id: 'source', type: 'nop', supported_telemetry: ['logs'] },
          ],
        },
      },
    });
    canvas.send({ type: 'unit.save' });
  });
  await waitFor(() => {
    expect(canvas.getSnapshot().matches({ ready: { unit: 'persisting' } })).toBe(true);
  });

  window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }));
  unmount();
  await act(async () => {});
  expect(releaseCalls()).toEqual([]);
});
