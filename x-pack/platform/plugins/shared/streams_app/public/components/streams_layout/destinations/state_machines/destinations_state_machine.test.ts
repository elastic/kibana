/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { STREAMS_DEFAULT_UNIT_ID } from '@kbn/streams-plugin/common';
import type { TimeState } from '@kbn/es-query';
import { Subject, type ObservedValueOf } from 'rxjs';
import { createActor, waitFor, type Actor, type AnyActorRef } from 'xstate';
import { createDefaultUnit } from '../../../../services/unit_repository';
import type { DestinationApiKeyGenerationDeps } from '../destination_api_keys';
import { getUnitDestinationWritePatterns, type UnitDestination } from '@kbn/streams-schema';
import {
  EMPTY_DESTINATION_CREATION_FORM,
  EMPTY_ELASTICSEARCH_DESTINATION_FORM,
  REMOTE_ELASTICSEARCH_TYPE,
  type DestinationCreationFormData,
  type ElasticsearchDestinationFormData,
} from '../types';
import {
  createDestinationsMachineImplementations,
  destinationsStateMachine,
  getDestinationViewModels,
  type DestinationsParentEvent,
  type DestinationsTimeDeps,
} from './destinations_state_machine';

type DestinationsActor = Actor<typeof destinationsStateMachine>;

const PRIVILEGES = 'POST /internal/streams/destinations/api_key/privileges';
const privilegesResponse = { canCreate: true, failure: 'none', missingPatterns: [] };
const REMOTE_KEY = 'remote-key-value-1';

describe('destinationsStateMachine', () => {
  const unitDefinition = createDefaultUnit();
  let fetch: jest.Mock;
  let parentSend: jest.Mock<void, [DestinationsParentEvent]>;
  let actor: DestinationsActor;
  let timeState$: Subject<ObservedValueOf<DestinationsTimeDeps['timeState$']>>;
  const toTimeState = (from: string, to: string): TimeState => ({
    timeRange: { from, to },
    asAbsoluteTimeRange: { from, to, mode: 'absolute' },
    start: Date.parse(from),
    end: Date.parse(to),
  });
  const timeState = toTimeState('1970-01-01T00:00:00.000Z', '1970-01-01T00:00:01.000Z');
  const emitTimeState = (kind: 'shift' | 'override', from: string, to: string) =>
    timeState$.next({ kind, timeState: toTimeState(from, to) });

  const apiKeyCalls = () =>
    fetch.mock.calls.filter(([endpoint]: [string]) => endpoint.includes('/destinations/api_key'));

  const s3FormData: DestinationCreationFormData = {
    ...EMPTY_DESTINATION_CREATION_FORM,
    storageKind: 'external_storage',
    destinationName: 'S3 archive',
    s3: {
      region: 'eu-west-1',
      bucket: 'demo-bucket',
      prefix: '',
      accessKeyId: 'AKIA',
      secretAccessKey: 'shh',
    },
  };

  const createS3Destination = (destinationName = s3FormData.destinationName) => {
    actor.send({ type: 'modal.openCreate' });
    actor.send({ type: 'destination.create', formData: { ...s3FormData, destinationName } });
  };

  const remoteFormData = (apiKey = REMOTE_KEY): DestinationCreationFormData => ({
    ...EMPTY_DESTINATION_CREATION_FORM,
    storageKind: 'remote_elasticsearch',
    destinationName: 'Central',
    remoteElasticsearch: {
      ...EMPTY_DESTINATION_CREATION_FORM.remoteElasticsearch,
      endpoint: 'https://es.example.com:443',
      apiKey,
    },
  });

  const failLocalPrivilegeCheck = async () => {
    await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));
    fetch.mockImplementationOnce(async () => {
      throw new Error('privilege check failed');
    });
    actor.send({ type: 'modal.openCreate' });
    actor.send({
      type: 'destination.create',
      formData: { ...EMPTY_DESTINATION_CREATION_FORM, destinationName: 'Logs' },
    });
    await waitFor(
      actor,
      (snapshot) =>
        snapshot.matches({ configuring: 'supplyingConfiguration' }) &&
        Boolean(snapshot.context.apiKeyError)
    );
  };

  beforeEach(() => {
    fetch = jest.fn(async (endpoint: string) =>
      endpoint.startsWith('GET /internal/streams/unit/') ? { destinations: {} } : privilegesResponse
    );
    timeState$ = new Subject();
    parentSend = jest.fn();
    const parentRef = {
      send: jest.fn(),
      _send: parentSend,
      getSnapshot: () => ({ context: {} }),
    } as unknown as AnyActorRef;
    actor = createActor(
      destinationsStateMachine.provide(
        createDestinationsMachineImplementations({
          toasts: coreMock.createStart().notifications.toasts,
          apiKeyGenerationDeps: {
            streamsRepositoryClient: { fetch },
            unitId: STREAMS_DEFAULT_UNIT_ID,
          } as unknown as DestinationApiKeyGenerationDeps,
          timeState,
          timeState$,
        })
      ),
      { input: { unitDefinition, parentRef } }
    );
    actor.start();
  });

  afterEach(() => {
    actor.stop();
  });

  it('resolves indices for the unit in apiKeyGenerationDeps', async () => {
    const unitActor = createActor(
      destinationsStateMachine.provide(
        createDestinationsMachineImplementations({
          toasts: coreMock.createStart().notifications.toasts,
          apiKeyGenerationDeps: {
            streamsRepositoryClient: { fetch },
            unitId: 'edge',
          } as unknown as DestinationApiKeyGenerationDeps,
          timeState,
          timeState$,
        })
      ),
      { input: { unitDefinition, parentRef: { send: jest.fn() } as unknown as AnyActorRef } }
    ).start();
    await waitFor(unitActor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));

    expect(fetch).toHaveBeenCalledWith(
      'GET /internal/streams/unit/{id}/_resolve_indices',
      expect.objectContaining({
        params: {
          path: { id: 'edge' },
          query: { start: '1970-01-01T00:00:00.000Z', end: '1970-01-01T00:00:01.000Z' },
        },
      })
    );
    unitActor.stop();
  });

  const resolveIndicesCalls = () =>
    fetch.mock.calls.filter(([endpoint]: [string]) => endpoint.includes('/_resolve_indices'));

  it('resolves indices once at start, for the page time range', async () => {
    await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));

    expect(resolveIndicesCalls()).toHaveLength(1);
  });

  it('resolves indices again for a new time range, and keeps the previous ones meanwhile', async () => {
    await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));
    fetch.mockResolvedValueOnce({
      destinations: { 'es-1': { indices: [{ name: 'logs-old', is_data_stream: false }] } },
    });
    actor.send({ type: 'resolvedIndices.reload' });
    await waitFor(actor, (snapshot) => snapshot.context.resolvedIndicesByDestination.has('es-1'));
    fetch.mockClear();

    emitTimeState('shift', '1970-01-01T00:00:00.000Z', '1970-01-01T00:00:02.000Z');

    expect(actor.getSnapshot().matches({ resolvedIndices: 'loading' })).toBe(true);
    expect(actor.getSnapshot().context.resolvedIndicesByDestination.get('es-1')).toEqual([
      { name: 'logs-old', is_data_stream: false },
    ]);
    await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));
    expect(resolveIndicesCalls()).toEqual([
      [
        'GET /internal/streams/unit/{id}/_resolve_indices',
        expect.objectContaining({
          params: expect.objectContaining({
            query: { start: '1970-01-01T00:00:00.000Z', end: '1970-01-01T00:00:02.000Z' },
          }),
        }),
      ],
    ]);
    expect(actor.getSnapshot().context.resolvedIndicesByDestination.size).toBe(0);
  });

  it('ignores an invalid form', () => {
    actor.send({ type: 'modal.openCreate' });
    actor.send({ type: 'destination.create', formData: EMPTY_DESTINATION_CREATION_FORM });

    expect(actor.getSnapshot().matches({ configuring: 'supplyingConfiguration' })).toBe(true);
    expect(actor.getSnapshot().context.creationContext).toBeUndefined();
    expect(parentSend).not.toHaveBeenCalled();
  });

  it('keeps the context when a destination is shown again by the same viewer', () => {
    actor.send({
      type: 'destinationDetail.show',
      destinationId: 'es-1',
      viewerId: 'viewer',
    });
    const { context } = actor.getSnapshot();
    const detailRef = context.destinationDetailRefs.get('es-1');

    actor.send({
      type: 'destinationDetail.show',
      destinationId: 'es-1',
      viewerId: 'viewer',
    });

    expect(detailRef).toBeDefined();
    expect(actor.getSnapshot().context).toBe(context);
    expect(getDestinationViewModels(actor.getSnapshot().context)).toBe(
      getDestinationViewModels(context)
    );
  });

  it('keeps the destination view models when unrelated context changes', () => {
    const before = getDestinationViewModels(actor.getSnapshot().context);

    actor.send({ type: 'modal.openCreate' });
    actor.send({ type: 'flyout.close' });

    expect(getDestinationViewModels(actor.getSnapshot().context)).toBe(before);
  });

  it('resolves indices once after a subsequent unit load and passes an abort signal', async () => {
    await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));
    actor.send({ type: 'unit.loaded', unitDefinition });
    fetch.mockClear();

    actor.send({ type: 'unit.loaded', unitDefinition });
    await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));

    const resolveCalls = fetch.mock.calls.filter(([endpoint]: [string]) =>
      endpoint.includes('/_resolve_indices')
    );
    expect(resolveCalls).toHaveLength(1);
    expect(resolveCalls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ['a refresh', () => ({ type: 'resolvedIndices.reload' as const })],
    ['a later unit load', () => ({ type: 'unit.loaded' as const, unitDefinition })],
  ])('keeps the previous indices while %s reloads them, like a range change', async (_, event) => {
    await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));
    actor.send({ type: 'unit.loaded', unitDefinition });
    fetch.mockResolvedValueOnce({
      destinations: {
        'es-1': { indices: [{ name: 'logs-old', is_data_stream: false }] },
      },
    });
    actor.send({ type: 'resolvedIndices.reload' });
    await waitFor(actor, (snapshot) => snapshot.context.resolvedIndicesByDestination.has('es-1'));
    await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));

    fetch.mockResolvedValueOnce({ destinations: {} });
    actor.send(event());

    expect(actor.getSnapshot().matches({ resolvedIndices: 'loading' })).toBe(true);
    expect(actor.getSnapshot().context.resolvedIndicesByDestination.has('es-1')).toBe(true);
    await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));
    expect(actor.getSnapshot().context.resolvedIndicesByDestination.size).toBe(0);
  });

  it('drops the previous indices when the reload fails, as they are of another range', async () => {
    await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));
    fetch.mockResolvedValueOnce({
      destinations: {
        'es-1': { indices: [{ name: 'logs-old', is_data_stream: false }] },
      },
    });
    actor.send({ type: 'resolvedIndices.reload' });
    await waitFor(actor, (snapshot) => snapshot.context.resolvedIndicesByDestination.has('es-1'));

    fetch.mockRejectedValueOnce(new Error('timed out'));
    actor.send({ type: 'resolvedIndices.reload' });

    await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'unavailable' }));
    expect(actor.getSnapshot().context.resolvedIndicesByDestination.size).toBe(0);
    expect(actor.getSnapshot().context.resolvedIndicesError?.message).toContain('timed out');
  });

  it('creates an S3 destination without minting an API key and sends the secrets to the parent', () => {
    createS3Destination();
    expect(apiKeyCalls()).toEqual([]);
    expect(actor.getSnapshot().matches({ configuring: 'persisting' })).toBe(true);
    expect(parentSend).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'unit.changed',
        intent: 'create',
        destinationIds: ['s3-archive'],
        secrets: { 's3-archive-access-key-id': 'AKIA', 's3-archive-secret-access-key': 'shh' },
      })
    );
    const [[sent]] = parentSend.mock.calls;
    const node = sent.unitDefinition.unit.destinations.find(
      ({ id }: UnitDestination) => id === 's3-archive'
    );
    expect(JSON.stringify(node)).not.toContain('AKIA');
    expect(JSON.stringify(node)).not.toContain('shh');
  });

  describe('creating after a staged deletion', () => {
    const persistedUnitDefinition = {
      ...unitDefinition,
      unit: {
        ...unitDefinition.unit,
        destinations: [
          ...unitDefinition.unit.destinations,
          {
            id: 'archive',
            name: 'Archive',
            type: 'elasticsearch',
            supported_telemetry: ['logs' as const],
          },
        ],
      },
    };
    const loadOnMap = (staged: typeof unitDefinition, reservedIds?: string[]) =>
      actor.send({
        type: 'unit.loaded',
        unitDefinition: staged,
        persistedUnitDefinition,
        reservedIds,
      });
    const expectRefused = () => {
      expect(parentSend).not.toHaveBeenCalled();
      expect(actor.getSnapshot().matches({ configuring: 'supplyingConfiguration' })).toBe(true);
      actor.send({ type: 'modal.closeCreate' });
    };

    beforeEach(() => loadOnMap(unitDefinition));

    it('reuses the name of the removed destination with the next id', () => {
      createS3Destination('Archive');

      expect(parentSend).toHaveBeenCalledWith(
        expect.objectContaining({ destinationIds: ['archive-2'] })
      );
      const [[{ unitDefinition: sent }]] = parentSend.mock.calls;
      expect(
        sent.unit.destinations
          .filter(({ name }: UnitDestination) => name === 'Archive')
          .map(({ id }: UnitDestination) => id)
      ).toEqual(['archive-2']);
    });

    it('takes the name back on Undo and never reuses archive-2 after Redo', () => {
      createS3Destination('Archive');
      const [[{ unitDefinition: recreated }]] = parentSend.mock.calls;
      actor.send({ type: 'unit.staged' });
      parentSend.mockClear();
      const reservedIds = ['archive', 'archive-2'];

      // Undo the create, then the removal: the saved destination is back on the Map.
      loadOnMap(unitDefinition, reservedIds);
      loadOnMap(persistedUnitDefinition, reservedIds);
      createS3Destination('Archive');
      expectRefused();

      // Redo both: the re-created destination is on the Map again.
      loadOnMap(unitDefinition, reservedIds);
      loadOnMap(recreated, reservedIds);
      createS3Destination('Archive');
      expectRefused();

      // Undo the create once more: the name is free, but archive-2 stays taken.
      loadOnMap(unitDefinition, reservedIds);
      createS3Destination('Archive');
      expect(parentSend).toHaveBeenCalledWith(
        expect.objectContaining({ destinationIds: ['archive-3'] })
      );
    });
  });

  it.each(['unit.persisted', 'unit.persistenceFailed'] as const)(
    'drops key values from context after %s',
    (type) => {
      createS3Destination();
      const [[{ unitDefinition: persisted }]] = parentSend.mock.calls;
      actor.send(
        type === 'unit.persisted'
          ? { type, destinationIds: ['s3-archive'], unitDefinition: persisted }
          : {
              type,
              destinationIds: ['s3-archive'],
              unitDefinition,
              message: 'nope',
              intent: 'create',
            }
      );
      expect(JSON.stringify(actor.getSnapshot().context)).not.toMatch(/AKIA|shh/);
    }
  );

  it('sends no key request when an S3 persist fails after a refused privilege check', async () => {
    await failLocalPrivilegeCheck();
    actor.send({ type: 'destination.create', formData: s3FormData });
    actor.send({
      type: 'unit.persistenceFailed',
      destinationIds: ['s3-archive'],
      unitDefinition,
      message: 'nope',
      intent: 'create',
    });
    expect(apiKeyCalls().map(([endpoint]: [string]) => endpoint)).toEqual([PRIVILEGES]);
  });

  it.each<[string, Partial<ElasticsearchDestinationFormData>, string[]]>([
    [
      'Auto default',
      {},
      ['logs-*-*', 'metrics-*-*', 'traces-*-*', 'logs-*', 'metrics-*', 'traces-*'],
    ],
    [
      'Auto custom logs and docs',
      {
        useCustomWritePatterns: true,
        customSignals: ['logs', 'docs'],
        logsIndex: 'logs-billing-*',
        docsWritePatterns: ['logs-orders-*', 'metrics-orders-*'],
      },
      ['logs-billing-*', 'logs-orders-*', 'metrics-orders-*'],
    ],
    [
      'Fixed shared name plus a docs index',
      {
        auto: false,
        staticNames: {
          logs: { dataset: 'billing', namespace: 'default' },
          metrics: { dataset: 'billing', namespace: 'default' },
          traces: { dataset: 'billing', namespace: 'default' },
        },
        logsIndex: 'logs-billing.otel-default',
        metricsIndex: 'metrics-billing.otel-default',
        tracesIndex: 'traces-billing.otel-default',
        docsIndex: 'accounting-2026',
      },
      [
        'logs-billing.otel-default',
        'metrics-billing.otel-default',
        'metrics-billing.prometheus-default',
        'traces-billing.otel-default',
        'accounting-2026',
      ],
    ],
    ['Fixed docs only', { auto: false, docsIndex: 'accounting-2026' }, ['accounting-2026']],
  ])(
    'checks privileges on the targets the save scopes the key to (%s)',
    async (_, elasticsearch, patterns) => {
      await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));
      actor.send({ type: 'modal.openCreate' });
      actor.send({
        type: 'destination.create',
        formData: {
          ...EMPTY_DESTINATION_CREATION_FORM,
          destinationName: 'Central',
          elasticsearch: { ...EMPTY_ELASTICSEARCH_DESTINATION_FORM, ...elasticsearch },
        },
      });
      await waitFor(actor, (snapshot) => snapshot.matches({ configuring: 'persisting' }));

      expect(apiKeyCalls()[0][1].params.body.patterns).toEqual(patterns);
      // The server mints from the stored destination, so the scopes must match.
      const [[sent]] = parentSend.mock.calls;
      const node = sent.unitDefinition.unit.destinations.find(
        ({ id }: UnitDestination) => id === 'central'
      );
      if (!node) {
        throw new Error('Expected the created destination');
      }
      expect(getUnitDestinationWritePatterns(node)).toEqual(patterns);
    }
  );

  it('keeps a unit loaded from outside when a destination is deleted afterwards', async () => {
    await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));
    actor.send({ type: 'unit.loaded', unitDefinition });
    const loaded = {
      ...unitDefinition,
      unit: {
        ...unitDefinition.unit,
        sources: [{ id: 'src-b', type: 'otlp', supported_telemetry: ['logs' as const] }],
        destinations: [
          { id: 'es-1', type: 'elasticsearch', supported_telemetry: ['logs' as const] },
        ],
      },
    };

    actor.send({ type: 'unit.loaded', unitDefinition: loaded });
    expect(actor.getSnapshot().context.unitDefinition).toBe(loaded);
    actor.send({ type: 'destination.delete', destinationId: 'es-1' });

    const [[deleted]] = parentSend.mock.calls;
    expect(deleted.unitDefinition.unit.sources).toEqual(loaded.unit.sources);
    expect(deleted.unitDefinition.unit.destinations).toEqual([]);
  });

  it('syncs the unit and notifies once when a delete is persisted', async () => {
    const toasts = coreMock.createStart().notifications.toasts;
    const deleteActor = createActor(
      destinationsStateMachine.provide(
        createDestinationsMachineImplementations({
          toasts,
          apiKeyGenerationDeps: {
            streamsRepositoryClient: { fetch },
            unitId: STREAMS_DEFAULT_UNIT_ID,
          } as unknown as DestinationApiKeyGenerationDeps,
          timeState,
          timeState$,
        })
      ),
      { input: { unitDefinition, parentRef: { send: jest.fn() } as unknown as AnyActorRef } }
    ).start();
    await waitFor(deleteActor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));

    deleteActor.send({ type: 'unit.persisted', destinationIds: ['es-1'], unitDefinition });

    expect(deleteActor.getSnapshot().context.unitDefinition).toBe(unitDefinition);
    expect(deleteActor.getSnapshot().context.hasReceivedUnit).toBe(true);
    expect(toasts.addSuccess).toHaveBeenCalledTimes(1);
    deleteActor.stop();
  });

  it('spawns details for a destination whose id is an Object.prototype key', () => {
    actor.send({
      type: 'destinationDetail.show',
      destinationId: 'constructor',
      viewerId: 'viewer',
    });

    const detailRef = actor.getSnapshot().context.destinationDetailRefs.get('constructor');
    expect(detailRef?.getSnapshot().context.destinationId).toBe('constructor');
    expect(actor.getSnapshot().context.resolvedIndicesByDestination.get('constructor')).toBe(
      undefined
    );
  });

  it('stops the destination details once their last viewer hides them', async () => {
    await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));
    actor.send({
      type: 'destinationDetail.show',
      destinationId: 'es-1',
      viewerId: 'row',
    });
    actor.send({
      type: 'destinationDetail.show',
      destinationId: 'es-1',
      viewerId: 'flyout',
    });
    const detailRef = actor.getSnapshot().context.destinationDetailRefs.get('es-1');

    actor.send({ type: 'destinationDetail.hide', destinationId: 'es-1', viewerId: 'row' });
    expect(actor.getSnapshot().context.destinationDetailRefs.get('es-1')).toBe(detailRef);
    expect(detailRef?.getSnapshot().status).toBe('active');

    actor.send({ type: 'destinationDetail.hide', destinationId: 'es-1', viewerId: 'flyout' });
    const { context } = actor.getSnapshot();
    expect(context.destinationDetailRefs.has('es-1')).toBe(false);
    expect(context.destinationDetailViewerIds.has('es-1')).toBe(false);
    expect(detailRef?.getSnapshot().status).toBe('stopped');
  });

  it('spawns new details when a destination is shown again after being hidden', async () => {
    await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));
    actor.send({
      type: 'destinationDetail.show',
      destinationId: 'es-1',
      viewerId: 'row',
    });
    const hidden = actor.getSnapshot().context.destinationDetailRefs.get('es-1');
    actor.send({ type: 'destinationDetail.hide', destinationId: 'es-1', viewerId: 'row' });

    actor.send({
      type: 'destinationDetail.show',
      destinationId: 'es-1',
      viewerId: 'row',
    });

    const detailRef = actor.getSnapshot().context.destinationDetailRefs.get('es-1');
    expect(detailRef).toBeDefined();
    expect(detailRef).not.toBe(hidden);
    expect(detailRef?.getSnapshot().context.indexStatsTimeRange).toEqual({ start: 0, end: 1000 });
  });

  it('reloads the shown destinations when the time range changes or is refreshed', async () => {
    await waitFor(actor, (snapshot) => snapshot.matches({ resolvedIndices: 'ready' }));
    actor.send({
      type: 'unit.loaded',
      unitDefinition: {
        ...unitDefinition,
        unit: {
          ...unitDefinition.unit,
          destinations: [
            { id: 'es-1', type: 'elasticsearch', supported_telemetry: ['logs' as const] },
          ],
        },
      },
    });
    actor.send({ type: 'destinationDetail.show', destinationId: 'es-1', viewerId: 'row' });
    const detailRef = actor.getSnapshot().context.destinationDetailRefs.get('es-1');
    if (!detailRef) {
      throw new Error('Expected destination details');
    }
    const isReady = () =>
      waitFor(detailRef, (snapshot) => snapshot.matches({ indexStats: 'ready' }));
    await isReady();

    // The stats wait for the indices of the new range, then load for it.
    emitTimeState('shift', '1970-01-01T00:00:00.000Z', '1970-01-01T00:00:02.000Z');
    expect(detailRef.getSnapshot().matches({ indexStats: 'pending' })).toBe(true);
    expect(detailRef.getSnapshot().context.indexStatsTimeRange).toEqual({ start: 0, end: 2000 });
    await isReady();

    emitTimeState('override', '1970-01-01T00:00:00.000Z', '1970-01-01T00:00:02.000Z');
    expect(detailRef.getSnapshot().matches({ indexStats: 'pending' })).toBe(true);
    await isReady();
  });

  it('ignores a hide for a destination without details', () => {
    const { context } = actor.getSnapshot();

    actor.send({ type: 'destinationDetail.hide', destinationId: 'es-1', viewerId: 'row' });

    expect(actor.getSnapshot().context.destinationDetailRefs).toBe(context.destinationDetailRefs);
  });

  it('checks privileges for a local Elasticsearch create and sends no key, so the save mints it', async () => {
    actor.send({ type: 'modal.openCreate' });
    actor.send({
      type: 'destination.create',
      formData: { ...EMPTY_DESTINATION_CREATION_FORM, destinationName: 'Logs' },
    });
    await waitFor(actor, (snapshot) => snapshot.matches({ configuring: 'persisting' }));
    expect(apiKeyCalls().map(([endpoint]: [string]) => endpoint)).toEqual([PRIVILEGES]);
    const [[sent]] = parentSend.mock.calls;
    expect(sent).toEqual(
      expect.objectContaining({ type: 'unit.changed', intent: 'create', destinationIds: ['logs'] })
    );
    expect(sent.secrets).toBeUndefined();
    const node = sent.unitDefinition.unit.destinations?.find(
      ({ id }: UnitDestination) => id === 'logs'
    );
    expect(node?.config).toEqual(
      expect.arrayContaining([{ name: 'api_key', value: { credential: 'logs-api-key' } }])
    );
  });

  it('keeps the create form with the save error and sends no key request when a local create fails to save', async () => {
    actor.send({ type: 'modal.openCreate' });
    actor.send({
      type: 'destination.create',
      formData: { ...EMPTY_DESTINATION_CREATION_FORM, destinationName: 'Logs' },
    });
    await waitFor(actor, (snapshot) => snapshot.matches({ configuring: 'persisting' }));
    const [[{ destinationIds }]] = parentSend.mock.calls;
    actor.send({
      type: 'unit.persistenceFailed',
      destinationIds,
      unitDefinition,
      message: 'nope',
      intent: 'create',
    });

    expect(actor.getSnapshot().matches({ configuring: 'failed' })).toBe(true);
    expect(actor.getSnapshot().context.persistenceError).toBe('nope');
    expect(apiKeyCalls().map(([endpoint]: [string]) => endpoint)).toEqual([PRIVILEGES]);
  });

  it('keeps the create form open with the privilege error when the check refuses', async () => {
    await failLocalPrivilegeCheck();

    expect(actor.getSnapshot().context.apiKeyError).toBe('privilege check failed');
    expect(parentSend).not.toHaveBeenCalled();
  });

  describe('remote Elasticsearch', () => {
    const createRemoteDestination = (formData = remoteFormData()) => {
      actor.send({ type: 'modal.openCreate' });
      actor.send({ type: 'destination.create', formData });
    };

    it('creates the destination without minting an API key and sends the key only as a secret', () => {
      createRemoteDestination(remoteFormData(`  ${REMOTE_KEY}  `));
      expect(apiKeyCalls()).toEqual([]);
      expect(actor.getSnapshot().matches({ configuring: 'persisting' })).toBe(true);
      expect(parentSend).toHaveBeenCalledTimes(1);
      const [[sent]] = parentSend.mock.calls;
      expect(sent).toEqual(
        expect.objectContaining({
          type: 'unit.changed',
          intent: 'create',
          destinationIds: ['central'],
          secrets: { 'central-api-key': REMOTE_KEY },
        })
      );
      const node = sent.unitDefinition.unit.destinations?.find(
        ({ id }: UnitDestination) => id === 'central'
      );
      expect(node).toEqual(
        expect.objectContaining({
          type: REMOTE_ELASTICSEARCH_TYPE,
          config: expect.arrayContaining([
            { name: 'api_key', value: { credential: 'central-api-key' } },
          ]),
        })
      );
      expect(JSON.stringify(sent.unitDefinition)).not.toContain(REMOTE_KEY);
    });

    it('ignores an incomplete remote form', () => {
      createRemoteDestination(remoteFormData(''));
      expect(apiKeyCalls()).toEqual([]);
      expect(parentSend).not.toHaveBeenCalled();
      expect(actor.getSnapshot().matches({ configuring: 'supplyingConfiguration' })).toBe(true);
    });

    it('keeps a key typed on the remote card out of an S3 create', () => {
      actor.send({ type: 'modal.openCreate' });
      actor.send({
        type: 'destination.create',
        formData: { ...s3FormData, remoteElasticsearch: remoteFormData().remoteElasticsearch },
      });
      expect(parentSend).toHaveBeenCalledTimes(1);
      const [[sent]] = parentSend.mock.calls;
      expect(sent.secrets).toEqual({
        's3-archive-access-key-id': 'AKIA',
        's3-archive-secret-access-key': 'shh',
      });
      expect(JSON.stringify(sent)).not.toContain(REMOTE_KEY);
    });

    it.each(['unit.persisted', 'unit.persistenceFailed'] as const)(
      'drops the key from context after %s',
      (type) => {
        createRemoteDestination();
        expect(parentSend).toHaveBeenCalledTimes(1);
        const [[{ unitDefinition: persisted }]] = parentSend.mock.calls;
        actor.send(
          type === 'unit.persisted'
            ? { type, destinationIds: ['central'], unitDefinition: persisted }
            : {
                type,
                destinationIds: ['central'],
                unitDefinition,
                message: 'nope',
                intent: 'create',
              }
        );
        expect(JSON.stringify(actor.getSnapshot().context)).not.toContain(REMOTE_KEY);
      }
    );

    it('sends no key request when a remote persist fails after a refused privilege check', async () => {
      await failLocalPrivilegeCheck();
      actor.send({ type: 'destination.create', formData: remoteFormData() });
      actor.send({
        type: 'unit.persistenceFailed',
        destinationIds: ['central'],
        unitDefinition,
        message: 'nope',
        intent: 'create',
      });
      expect(actor.getSnapshot().matches({ configuring: 'failed' })).toBe(true);
      expect(apiKeyCalls().map(([endpoint]: [string]) => endpoint)).toEqual([PRIVILEGES]);
    });
  });
});
