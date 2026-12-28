/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { STREAMS_DEFAULT_UNIT_ID, UNIT_CHANGED_CODE } from '@kbn/streams-plugin/common';
import { coreMock } from '@kbn/core/public/mocks';
import type { TimeState } from '@kbn/es-query';
import { EMPTY } from 'rxjs';
import { createActor, waitFor, type Actor } from 'xstate';
import { createDefaultUnit, createUnitRepository } from '../../../../services/unit_repository';
import type { DestinationApiKeyGenerationDeps } from '../destination_api_keys';
import { EMPTY_DESTINATION_CREATION_FORM } from '../types';
import {
  destinationsTableStateMachine,
  type DestinationsTableStateInput,
} from './destinations_table_state_machine';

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

const startTable = async (
  unitDeps: Pick<DestinationsTableStateInput, 'loadUnitDefinition' | 'persistUnitDefinition'>
): Promise<TableActor> => {
  const fetch = jest.fn(async (endpoint: string) =>
    endpoint.startsWith('GET /internal/streams/unit/') ? { destinations: {} } : {}
  );
  const actor = createActor(destinationsTableStateMachine, {
    input: {
      toasts: coreMock.createStart().notifications.toasts,
      apiKeyGenerationDeps: {
        streamsRepositoryClient: { fetch },
        unitId: STREAMS_DEFAULT_UNIT_ID,
      } as unknown as DestinationApiKeyGenerationDeps,
      timeState,
      timeState$: EMPTY,
      ...unitDeps,
    },
  });
  actor.start();
  await waitForReady(actor);
  return actor;
};

const s3FormData = {
  ...EMPTY_DESTINATION_CREATION_FORM,
  storageKind: 'external_storage' as const,
  destinationName: 'Archive',
  s3: {
    region: 'eu-west-1',
    bucket: 'demo',
    prefix: '',
    accessKeyId: 'a',
    secretAccessKey: 'b',
  },
};

describe('destinationsTableStateMachine', () => {
  const unit = createDefaultUnit();
  let actor: TableActor;
  let load: jest.Mock;
  let persist: jest.Mock;

  beforeEach(async () => {
    load = jest.fn().mockResolvedValue(unit);
    persist = jest.fn(async (unitDefinition) => unitDefinition);
    actor = await startTable({ loadUnitDefinition: load, persistUnitDefinition: persist });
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
      formData: s3FormData,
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
});

describe('destinationsTableStateMachine against a changed Map', () => {
  const R1 = '1'.repeat(64);
  const R2 = '2'.repeat(64);
  const CHANGED_MESSAGE = 'The saved Map has changed. Reload the page and try again.';
  const PUT = 'PUT /internal/streams/unit/{id}';
  const unit = createDefaultUnit();
  let actor: TableActor;
  let unitFetch: jest.Mock;

  const sentRevisions = () =>
    unitFetch.mock.calls
      .filter(([endpoint]: [string]) => endpoint === PUT)
      .map(([, { params }]) => params.body.expected_revision);

  beforeEach(async () => {
    unitFetch = jest.fn(async (endpoint: string) => {
      if (endpoint === 'GET /internal/streams/unit/{id}') {
        return { ...unit, revision: R1 };
      }
      throw Object.assign(new Error(CHANGED_MESSAGE), {
        name: 'HttpFetchError',
        request: {},
        body: {
          statusCode: 409,
          error: 'Conflict',
          message: CHANGED_MESSAGE,
          attributes: { data: { code: UNIT_CHANGED_CODE, current_revision: R2 } },
        },
      });
    });
    const repository = createUnitRepository({
      streamsRepositoryClient: { fetch: unitFetch } as never,
      unitId: STREAMS_DEFAULT_UNIT_ID,
    });
    actor = await startTable({
      loadUnitDefinition: repository.load,
      persistUnitDefinition: repository.persist,
    });
  });

  afterEach(() => {
    actor.stop();
  });

  it('shows the server message and keeps the loaded unit when a delete is refused', async () => {
    const { destinationsRef } = actor.getSnapshot().context;
    expect(actor.getSnapshot().context.unitDefinition).toEqual(unit);

    destinationsRef.send({ type: 'destination.delete', destinationId: 'debug-out' });
    await waitFor(actor, (snapshot) => snapshot.matches('failed'));

    const { context } = actor.getSnapshot();
    expect(context.error?.message).toBe(CHANGED_MESSAGE);
    expect(context.unitDefinition).toEqual(unit);
    expect(destinationsRef.getSnapshot().context.unitDefinition).toEqual(unit);
    expect(sentRevisions()).toEqual([R1]);
  });

  it('keeps a refused create as a known failure in the create form', async () => {
    const { destinationsRef } = actor.getSnapshot().context;
    destinationsRef.send({ type: 'modal.openCreate' });
    destinationsRef.send({ type: 'destination.create', formData: s3FormData });
    await waitFor(actor, (snapshot) => snapshot.matches('failed'));

    expect(destinationsRef.getSnapshot().matches({ configuring: 'supplyingConfiguration' })).toBe(
      true
    );
    expect(destinationsRef.getSnapshot().context.persistenceError).toBe(CHANGED_MESSAGE);
    expect(actor.getSnapshot().context.error).toBeUndefined();
    expect(actor.getSnapshot().context.unitDefinition).toEqual(unit);
    expect(sentRevisions()).toEqual([R1]);
  });
});
