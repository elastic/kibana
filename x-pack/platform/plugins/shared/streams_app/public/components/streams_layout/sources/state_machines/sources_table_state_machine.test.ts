/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { createActor, waitFor, type Actor } from 'xstate';
import { createDefaultUnit, type Unit } from '../../../../services/unit_repository';
import type { StreamsTelemetryClient } from '../../../../telemetry/client';
import type { SourceApiKeyGenerationDeps } from '../source_api_keys';
import { sourcesTableStateMachine } from './sources_table_state_machine';

type TableActor = Actor<typeof sourcesTableStateMachine>;

const waitForReady = (actor: TableActor) => waitFor(actor, (snapshot) => snapshot.matches('ready'));

describe('sourcesTableStateMachine telemetry', () => {
  const unit = createDefaultUnit();
  const telemetryClient = { trackCreatedComponents: jest.fn() };
  let actor: TableActor;
  let persist: jest.Mock;

  const withSource = (): Unit => ({
    ...unit,
    unit: {
      ...unit.unit,
      sources: [
        ...(unit.unit.sources ?? []),
        { id: 'new', name: 'New', type: 'otlp', supported_telemetry: ['logs'] },
      ],
    },
  });

  beforeEach(async () => {
    telemetryClient.trackCreatedComponents.mockReset();
    persist = jest.fn(async (unitDefinition) => unitDefinition);
    actor = createActor(sourcesTableStateMachine, {
      input: {
        toasts: coreMock.createStart().notifications.toasts,
        telemetryClient: telemetryClient as unknown as StreamsTelemetryClient,
        apiKeyGenerationDeps: {
          streamsRepositoryClient: { fetch: jest.fn(async () => ({})) },
          unitId: 'default',
        } as unknown as SourceApiKeyGenerationDeps,
        loadUnitDefinition: jest.fn().mockResolvedValue(unit),
        persistUnitDefinition: persist,
      },
    });
    actor.start();
    await waitForReady(actor);
  });

  afterEach(() => {
    actor.stop();
  });

  it('reports the created components once a create is persisted', async () => {
    const created = withSource();
    persist.mockResolvedValueOnce(created);

    actor.send({
      type: 'unit.changed',
      unitDefinition: created,
      sourceIds: ['new'],
      intent: 'create',
    });
    await waitForReady(actor);

    expect(telemetryClient.trackCreatedComponents).toHaveBeenCalledTimes(1);
    expect(telemetryClient.trackCreatedComponents).toHaveBeenCalledWith(unit, created);
  });

  it('reports nothing for a delete', async () => {
    actor.send({
      type: 'unit.changed',
      unitDefinition: unit,
      sourceIds: ['nop'],
      intent: 'delete',
    });
    await waitForReady(actor);

    expect(telemetryClient.trackCreatedComponents).not.toHaveBeenCalled();
  });

  it('reports nothing when the persist fails', async () => {
    persist.mockRejectedValueOnce(new Error('boom'));

    actor.send({
      type: 'unit.changed',
      unitDefinition: withSource(),
      sourceIds: ['new'],
      intent: 'create',
    });
    await waitFor(actor, (snapshot) => snapshot.matches('failed'));

    expect(telemetryClient.trackCreatedComponents).not.toHaveBeenCalled();
  });

  it('still persists when the telemetry client throws', async () => {
    telemetryClient.trackCreatedComponents.mockImplementation(() => {
      throw new Error('telemetry');
    });
    const created = withSource();
    persist.mockResolvedValueOnce(created);

    actor.send({
      type: 'unit.changed',
      unitDefinition: created,
      sourceIds: ['new'],
      intent: 'create',
    });
    await waitForReady(actor);

    expect(actor.getSnapshot().context.unitDefinition).toBe(created);
  });
});
