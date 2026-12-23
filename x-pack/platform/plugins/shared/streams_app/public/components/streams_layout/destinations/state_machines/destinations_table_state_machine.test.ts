/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { STREAMS_DEFAULT_UNIT_ID } from '@kbn/streams-plugin/common';
import { coreMock } from '@kbn/core/public/mocks';
import type { TimeState } from '@kbn/es-query';
import { EMPTY } from 'rxjs';
import { createActor, waitFor, type Actor } from 'xstate';
import { createDefaultUnit, type Unit } from '../../../../services/unit_repository';
import type { StreamsTelemetryClient } from '../../../../telemetry/client';
import type { DestinationApiKeyGenerationDeps } from '../destination_api_keys';
import { EMPTY_DESTINATION_CREATION_FORM } from '../types';
import { destinationsTableStateMachine } from './destinations_table_state_machine';

type TableActor = Actor<typeof destinationsTableStateMachine>;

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

const waitForReady = (actor: TableActor) => waitFor(actor, (snapshot) => snapshot.matches('ready'));

describe('destinationsTableStateMachine', () => {
  const unit = createDefaultUnit();
  const telemetryClient = { trackCreatedComponents: jest.fn() };
  let actor: TableActor;
  let load: jest.Mock;
  let persist: jest.Mock;

  beforeEach(async () => {
    const fetch = jest.fn(async (endpoint: string) =>
      endpoint.startsWith('GET /internal/streams/unit/') ? { destinations: {} } : {}
    );
    telemetryClient.trackCreatedComponents.mockReset();
    load = jest.fn().mockResolvedValue(unit);
    persist = jest.fn(async (unitDefinition) => unitDefinition);
    actor = createActor(destinationsTableStateMachine, {
      input: {
        toasts: coreMock.createStart().notifications.toasts,
        telemetryClient: telemetryClient as unknown as StreamsTelemetryClient,
        apiKeyGenerationDeps: {
          streamsRepositoryClient: { fetch },
          unitId: STREAMS_DEFAULT_UNIT_ID,
        } as unknown as DestinationApiKeyGenerationDeps,
        timeState,
        timeState$: EMPTY,
        loadUnitDefinition: load,
        persistUnitDefinition: persist,
      },
    });
    actor.start();
    await waitForReady(actor);
  });

  afterEach(() => {
    actor.stop();
  });

  it('passes event secrets to persist and clears them after', async () => {
    actor.send({
      type: 'unit.changed',
      unitDefinition: unit,
      destinationIds: ['s3-archive'],
      intent: 'create',
      secrets: { 's3-archive-access-key-id': 'AKIA' },
    });
    await waitForReady(actor);
    expect(persist).toHaveBeenCalledWith(unit, { 's3-archive-access-key-id': 'AKIA' });
    expect(actor.getSnapshot().context.pendingSecrets).toBeUndefined();
  });

  it('clears pending secrets when persist fails without storing an error for a failed create', async () => {
    persist.mockRejectedValueOnce(new Error('boom'));
    actor.send({
      type: 'unit.changed',
      unitDefinition: unit,
      destinationIds: ['s3-archive'],
      intent: 'create',
      secrets: { 'x-secret-access-key': 'y' },
    });
    await waitFor(actor, (snapshot) => snapshot.matches('failed'));
    expect(actor.getSnapshot().context.pendingSecrets).toBeUndefined();
    expect(actor.getSnapshot().context.error).toBeUndefined();
  });

  it.each([
    [
      'supplyingConfiguration',
      'is refused by Kibana',
      Object.assign(new Error('Missing privileges'), {
        name: 'HttpFetchError',
        request: {},
        body: { statusCode: 403, message: 'Missing privileges' },
      }),
    ],
    ['failed', 'gets no answer', new Error('Failed to fetch')],
  ] as const)('sends the create form to %s when the save %s', async (configuring, _, error) => {
    persist.mockRejectedValueOnce(error);
    const { destinationsRef } = actor.getSnapshot().context;
    destinationsRef.send({ type: 'modal.openCreate' });
    destinationsRef.send({
      type: 'destination.create',
      formData: {
        ...EMPTY_DESTINATION_CREATION_FORM,
        storageKind: 'external_storage',
        destinationName: 'Archive',
        s3: {
          region: 'eu-west-1',
          bucket: 'demo',
          prefix: '',
          accessKeyId: 'a',
          secretAccessKey: 'b',
        },
      },
    });

    await waitFor(actor, (snapshot) => snapshot.matches('failed'));
    expect(destinationsRef.getSnapshot().matches({ configuring })).toBe(true);
  });

  it('stores the error when a reload after a failed create fails', async () => {
    persist.mockRejectedValueOnce(new Error('boom'));
    actor.send({
      type: 'unit.changed',
      unitDefinition: unit,
      destinationIds: ['s3-archive'],
      intent: 'create',
    });
    await waitFor(actor, (snapshot) => snapshot.matches('failed'));
    load.mockRejectedValueOnce(new Error('offline'));
    actor.send({ type: 'unit.reload' });
    await waitFor(
      actor,
      (snapshot) => snapshot.matches('failed') && snapshot.context.error?.message === 'offline'
    );
  });

  describe('telemetry', () => {
    const withDestination = (): Unit => ({
      ...unit,
      unit: {
        ...unit.unit,
        destinations: [
          ...(unit.unit.destinations ?? []),
          { id: 'new', name: 'New', type: 'elasticsearch', supported_telemetry: ['logs'] },
        ],
      },
    });

    it('reports the created components once a create is persisted', async () => {
      const created = withDestination();
      persist.mockResolvedValueOnce(created);

      actor.send({
        type: 'unit.changed',
        unitDefinition: created,
        destinationIds: ['new'],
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
        destinationIds: ['debug'],
        intent: 'delete',
      });
      await waitForReady(actor);

      expect(telemetryClient.trackCreatedComponents).not.toHaveBeenCalled();
    });

    it('reports nothing when the persist fails', async () => {
      persist.mockRejectedValueOnce(new Error('boom'));

      actor.send({
        type: 'unit.changed',
        unitDefinition: withDestination(),
        destinationIds: ['new'],
        intent: 'create',
      });
      await waitFor(actor, (snapshot) => snapshot.matches('failed'));

      expect(telemetryClient.trackCreatedComponents).not.toHaveBeenCalled();
    });

    it('still persists when the telemetry client throws', async () => {
      telemetryClient.trackCreatedComponents.mockImplementation(() => {
        throw new Error('telemetry');
      });
      const created = withDestination();
      persist.mockResolvedValueOnce(created);

      actor.send({
        type: 'unit.changed',
        unitDefinition: created,
        destinationIds: ['new'],
        intent: 'create',
      });
      await waitForReady(actor);

      expect(actor.getSnapshot().context.unitDefinition).toBe(created);
    });
  });
});
