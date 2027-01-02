/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TimeState } from '@kbn/es-query';
import type { AnalyticsServiceSetup } from '@kbn/core/public';
import { BehaviorSubject, EMPTY } from 'rxjs';
import { createActor, createMachine, waitFor } from 'xstate';
import { coreMock } from '@kbn/core/public/mocks';
import type { IKbnUrlStateStorage } from '@kbn/kibana-utils-browser';
import { STREAMS_DEFAULT_UNIT_ID } from '@kbn/streams-plugin/common';
import { createDefaultUnit, type Unit } from '../../../../../services/unit_repository';
import { getUnitSources, withUnitSources } from '../../../../streams_layout/sources/source_models';
import type { DestinationApiKeyGenerationDeps } from '../../../../streams_layout/destinations/destination_api_keys';
import type { destinationsStateMachine } from '../../../../streams_layout/destinations/state_machines/destinations_state_machine';
import type { sourcesStateMachine } from '../../../../streams_layout/sources/state_machines/sources_state_machine';
import {
  canvasStateMachine,
  createCanvasMachineImplementations,
  hasUnitChanges,
} from './canvas_state_machine';
import { defaultCanvasUrlState } from './types';
import { UnitTelemetryClient } from '../../../../../telemetry/unit_client';
import { runLeaveDiscard, waitForUnitSettled, type CanvasService } from './wait_for_unit_settled';

const saved = { id: 'saved' };
const edited = { id: 'edited' };

type FakeSnapshot = ReturnType<typeof snapshot>;

const snapshot = (unitState: string, context: Record<string, unknown> = {}) => ({
  matches: (value: { ready?: { unit?: string } }) => value.ready?.unit === unitState,
  context: { unit: saved, nextUnit: edited, ...context },
});

const createService = (initial: FakeSnapshot) => {
  let current = initial;
  const listeners = new Set<(next: FakeSnapshot) => void>();
  const service = {
    getSnapshot: () => current,
    subscribe: (listener: (next: FakeSnapshot) => void) => {
      listeners.add(listener);
      return { unsubscribe: () => listeners.delete(listener) };
    },
  };
  const emit = (next: FakeSnapshot) => {
    current = next;
    listeners.forEach((listener) => listener(next));
  };
  return { service: service as unknown as CanvasService, emit, listeners };
};

describe('waitForUnitSettled', () => {
  it('resolves discarded once the reload after an unanswered Save shows the saved unit', async () => {
    const { service, emit, listeners } = createService(snapshot('discarding'));
    const outcome = waitForUnitSettled(service);
    emit(snapshot('ready', { nextUnit: saved }));

    await expect(outcome).resolves.toBe('discarded');
    expect(listeners.size).toBe(0);
  });

  it('resolves changed when the reload brings another unit than the Map had', async () => {
    const { service, emit } = createService(snapshot('discarding'));
    const outcome = waitForUnitSettled(service);
    emit(snapshot('ready', { nextUnit: saved, savedUnitChangedOnDiscard: true }));

    await expect(outcome).resolves.toBe('changed');
  });

  it('resolves failed when the reload fails', async () => {
    const { service, emit } = createService(snapshot('discarding'));
    const outcome = waitForUnitSettled(service);
    emit(snapshot('ready', { discardError: new Error('Rejected') }));

    await expect(outcome).resolves.toBe('failed');
  });
});

describe('runLeaveDiscard', () => {
  const savedUnit = createDefaultUnit();
  const withNewSource = withUnitSources(savedUnit, [
    ...getUnitSources(savedUnit),
    { id: 'intake', type: 'otlp', supported_telemetry: ['logs'] },
  ]);
  const refuse = () => false;

  it('discards a new source locally and leaves without a unit request', async () => {
    const load = jest.fn(async () => savedUnit);
    const persist = jest.fn(async (unit: Unit) => unit);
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
    const implementations = createCanvasMachineImplementations({
      core: coreMock.createStart(),
      urlStateStorageContainer: {
        get: () => undefined,
        set: jest.fn(),
      } as unknown as IKbnUrlStateStorage,
      apiKeyGenerationDeps: {
        streamsRepositoryClient: { fetch: jest.fn() },
        unitId: STREAMS_DEFAULT_UNIT_ID,
      } as unknown as DestinationApiKeyGenerationDeps,
      timeState,
      timeState$: EMPTY,
      loadUnitDefinition: load,
      persistUnitDefinition: persist,
      telemetryClient: new UnitTelemetryClient(
        {
          reportEvent: jest.fn(),
        } as unknown as AnalyticsServiceSetup,
        new BehaviorSubject({})
      ),
      createHistoryRef: { current: { record: jest.fn(), reset: jest.fn() } },
    });
    const idle = createMachine({ initial: 'idle', states: { idle: {} } });
    const canvas = createActor(
      canvasStateMachine.provide({
        ...implementations,
        actors: {
          ...implementations.actors,
          sourcesMachine: idle as unknown as typeof sourcesStateMachine,
          destinationsMachine: idle as unknown as typeof destinationsStateMachine,
        },
      }),
      { input: defaultCanvasUrlState }
    ).start();
    await waitFor(canvas, (state) => state.matches({ ready: { unit: 'ready' } }));
    canvas.send({
      type: 'unit.changed',
      unitDefinition: withNewSource,
      sourceIds: ['intake'],
      intent: 'create',
    });
    expect(hasUnitChanges(canvas.getSnapshot().context)).toBe(true);
    const discardUnit = () => {
      canvas.send({ type: 'unit.discard' });
      return true;
    };

    await expect(runLeaveDiscard(canvas, discardUnit)).resolves.toBe('discarded');
    expect(load).toHaveBeenCalledTimes(1);
    expect(persist).not.toHaveBeenCalled();
    canvas.stop();
  });

  it('is refused when the Map still has changes', async () => {
    const { service } = createService(
      snapshot('ready', { unit: savedUnit, nextUnit: withNewSource })
    );

    await expect(runLeaveDiscard(service, refuse)).resolves.toBe('refused');
  });
});
