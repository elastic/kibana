/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { createActor, waitFor, type Actor } from 'xstate';
import { createDefaultUnit } from '../../../../services/unit_repository';
import type { StreamsTelemetryClient } from '../../../../telemetry/client';
import { createUnitSource, withUnitSources } from '../source_models';
import type { SourceApiKeyGenerationDeps } from '../source_api_keys';
import { sourcesTableStateMachine } from './sources_table_state_machine';

type TableActor = Actor<typeof sourcesTableStateMachine>;

const waitForReady = (actor: TableActor) => waitFor(actor, (snapshot) => snapshot.matches('ready'));

describe('sourcesTableStateMachine telemetry', () => {
  const unit = createDefaultUnit();
  const telemetryClient = { trackCreatedComponents: jest.fn() };
  let actor: TableActor;
  let persist: jest.Mock;

  const created = withUnitSources(unit, [
    createUnitSource({ id: 'new', name: 'New', type: 'otlp' }),
  ]);
  const create = () =>
    actor.send({
      type: 'unit.changed',
      unitDefinition: created,
      sourceIds: ['new'],
      intent: 'create',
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
    create();
    await waitForReady(actor);

    expect(telemetryClient.trackCreatedComponents).toHaveBeenCalledTimes(1);
    expect(telemetryClient.trackCreatedComponents).toHaveBeenCalledWith(unit, created);
  });

  it('reports nothing when the persist fails', async () => {
    persist.mockRejectedValueOnce(new Error('boom'));

    create();
    await waitFor(actor, (snapshot) => snapshot.matches('failed'));

    expect(telemetryClient.trackCreatedComponents).not.toHaveBeenCalled();
  });
});
