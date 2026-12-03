/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createDefaultUnit } from '../../../../../services/unit_repository';
import { getUnitSources, withUnitSources } from '../../../../streams_layout/sources/source_models';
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
  it('resolves saved after a Save that went through', async () => {
    const { service, emit, listeners } = createService(snapshot('validating'));
    const outcome = waitForUnitSettled(service);
    emit(snapshot('persisting'));
    emit(snapshot('ready', { nextUnit: saved }));

    await expect(outcome).resolves.toBe('saved');
    expect(listeners.size).toBe(0);
  });

  it('resolves failed after a failed Save', async () => {
    const { service, emit } = createService(snapshot('validating'));
    const outcome = waitForUnitSettled(service);
    emit(snapshot('saveFailed'));

    await expect(outcome).resolves.toBe('failed');
  });

  it('resolves discarded after a Discard request, also through the reload of an unanswered one', async () => {
    const { service, emit } = createService(snapshot('discarding'));
    const outcome = waitForUnitSettled(service);
    emit(snapshot('reloading', { discardUnconfirmed: true }));
    emit(snapshot('ready', { nextUnit: saved }));

    await expect(outcome).resolves.toBe('discarded');
  });

  it('resolves failed when the reload after an unanswered Discard still finds the new source', async () => {
    const { service, emit } = createService(snapshot('discarding'));
    const outcome = waitForUnitSettled(service);
    emit(snapshot('reloading', { discardUnconfirmed: true }));
    emit(snapshot('ready', { nextUnit: saved, newSourceIds: ['intake'] }));

    await expect(outcome).resolves.toBe('failed');
  });

  it('resolves failed when the Discard request failed', async () => {
    const { service, emit } = createService(snapshot('discarding'));
    const outcome = waitForUnitSettled(service);
    emit(snapshot('ready', { discardError: new Error('Rejected') }));

    await expect(outcome).resolves.toBe('failed');
  });

  it('reads a local Discard from the Map, with nothing running', async () => {
    await expect(
      waitForUnitSettled(createService(snapshot('ready', { nextUnit: saved })).service)
    ).resolves.toBe('discarded');
    await expect(waitForUnitSettled(createService(snapshot('ready')).service)).resolves.toBe(
      'failed'
    );
  });
});

describe('runLeaveDiscard', () => {
  const savedUnit = createDefaultUnit();
  const withNewSource = withUnitSources(savedUnit, [
    ...getUnitSources(savedUnit),
    { id: 'intake', type: 'otlp', supported_telemetry: ['logs'] },
  ]);
  const refuse = () => false;

  it('waits for the Discard that the Map took', async () => {
    const { service, emit } = createService(snapshot('ready'));
    const outcome = runLeaveDiscard(service, () => {
      emit(snapshot('discarding'));
      return true;
    });
    emit(snapshot('ready', { nextUnit: saved }));

    await expect(outcome).resolves.toBe('discarded');
  });

  it('counts as discarded when a request finished with nothing left to discard', async () => {
    const { service } = createService(
      snapshot('ready', { unit: savedUnit, nextUnit: savedUnit, newSourceIds: [] })
    );

    await expect(runLeaveDiscard(service, refuse)).resolves.toBe('discarded');
  });

  it('is refused while a request runs, even with nothing left to discard', async () => {
    const { service } = createService(
      snapshot('persisting', { unit: savedUnit, nextUnit: savedUnit })
    );

    await expect(runLeaveDiscard(service, refuse)).resolves.toBe('refused');
  });

  it('is refused when the Map still has changes', async () => {
    const { service } = createService(
      snapshot('ready', { unit: withNewSource, nextUnit: withNewSource, newSourceIds: ['intake'] })
    );

    await expect(runLeaveDiscard(service, refuse)).resolves.toBe('refused');
  });
});
