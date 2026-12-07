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
import { createDefaultUnit } from '../../../../services/unit_repository';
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
  let actor: TableActor;
  let load: jest.Mock;
  let persist: jest.Mock;
  let fetch: jest.Mock;

  beforeEach(async () => {
    fetch = jest.fn(async (endpoint: string) => {
      if (endpoint.startsWith('GET /internal/streams/unit/')) {
        return { destinations: {} };
      }
      return endpoint === 'POST /internal/streams/destinations/api_key/privileges'
        ? { canCreate: true, failure: 'none', missingPatterns: [] }
        : {};
    });
    load = jest.fn().mockResolvedValue(unit);
    persist = jest.fn(async (unitDefinition) => unitDefinition);
    actor = createActor(destinationsTableStateMachine, {
      input: {
        toasts: coreMock.createStart().notifications.toasts,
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

  it('creates a local Elasticsearch destination with one PUT and no key request', async () => {
    const { destinationsRef } = actor.getSnapshot().context;
    destinationsRef.send({ type: 'modal.openCreate' });
    destinationsRef.send({
      type: 'destination.create',
      formData: { ...EMPTY_DESTINATION_CREATION_FORM, destinationName: 'Logs' },
    });
    await waitFor(destinationsRef, (snapshot) => snapshot.matches({ configuring: 'idle' }));

    expect(persist).toHaveBeenCalledTimes(1);
    const [[saved, secrets]] = persist.mock.calls;
    expect(secrets).toBeUndefined();
    expect(saved.unit.destinations).toContainEqual(
      expect.objectContaining({
        id: 'logs',
        type: 'elasticsearch',
        config: expect.arrayContaining([
          { name: 'api_key', value: { credential: 'logs-api-key' } },
        ]),
      })
    );
    expect(
      fetch.mock.calls
        .map(([endpoint]: [string]) => endpoint)
        .filter((endpoint) => endpoint.includes('/destinations/api_key'))
    ).toEqual(['POST /internal/streams/destinations/api_key/privileges']);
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
});
