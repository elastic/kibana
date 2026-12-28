/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { createActor, createMachine, fromPromise } from 'xstate';
import { createDefaultUnit, type Unit } from '../../../../services/unit_repository';
import type { SourceApiKeyGenerationDeps, SourceApiKeyPrivileges } from '../source_api_keys';
import {
  createRuntimeMetadata,
  createUnitSource,
  getConfiguredSources,
  withUnitSources,
} from '../source_models';
import type { RevealedApiKey, SourceApiKey, SourceType } from '../types';
import {
  createSourcesMachineImplementations,
  sourcesStateMachine,
  type GenerateApiKeyOutput,
  type LoadApiKeysOutput,
} from './sources_state_machine';

const sourceEnvironment = { managedInputBaseUrl: 'https://managed.example.test' };
type Telemetry = Parameters<typeof createUnitSource>[0]['supportedTelemetry'];

const apiKey: SourceApiKey = { id: 'key-1', name: 'key', createdAt: '2026-01-01T00:00:00.000Z' };

describe('sourcesStateMachine when a loaded unit changes a source in place', () => {
  const withSource = (type: SourceType, supportedTelemetry?: Telemetry): Unit =>
    withUnitSources(createDefaultUnit(), [
      createUnitSource({ id: 'src', name: 'src', type, supportedTelemetry }),
    ]);

  const startWith = (unitDefinition: Unit) => {
    const [source] = getConfiguredSources(unitDefinition);
    const actor = createActor(
      sourcesStateMachine.provide(
        createSourcesMachineImplementations({
          apiKeyGenerationDeps: {} as unknown as SourceApiKeyGenerationDeps,
          toasts: coreMock.createStart().notifications.toasts,
        })
      ),
      {
        input: {
          unitDefinition,
          metadataBySourceId: { src: createRuntimeMetadata(source, sourceEnvironment) },
          apiKeysBySourceId: { src: [apiKey] },
          sourceEnvironment,
          parentRef: createActor(createMachine({})),
        },
      }
    );
    actor.start();
    return actor;
  };

  it('derives the endpoint again when the source type changes', () => {
    const actor = startWith(withSource('otlp'));
    expect(actor.getSnapshot().context.metadataBySourceId.src.endpoint).toBe(
      'https://managed.example.test/sources/otlp/src'
    );

    actor.send({ type: 'unit.loaded', unitDefinition: withSource('async_bulk') });

    const { metadataBySourceId } = actor.getSnapshot().context;
    expect(metadataBySourceId.src.endpoint).toBe(
      'https://managed.example.test/sources/elasticsearch/src/_bulk'
    );
    expect(metadataBySourceId.src.endpoints.map(({ id }) => id)).toEqual(['bulk', 'bulkTarget']);
    actor.stop();
  });

  it('derives the endpoints again when the signals change', () => {
    const actor = startWith(withSource('otlp', ['logs']));
    expect(
      actor.getSnapshot().context.metadataBySourceId.src.endpoints.map(({ id }) => id)
    ).toEqual(['logs']);

    actor.send({ type: 'unit.loaded', unitDefinition: withSource('otlp', ['logs', 'traces']) });

    expect(
      actor.getSnapshot().context.metadataBySourceId.src.endpoints.map(({ id }) => id)
    ).toEqual(['logs', 'traces']);
    actor.stop();
  });

  it('drops the cached API keys when the source type changes and keeps them otherwise', () => {
    const actor = startWith(withSource('otlp'));

    actor.send({ type: 'unit.loaded', unitDefinition: withSource('otlp') });
    expect(actor.getSnapshot().context.apiKeysBySourceId).toEqual({ src: [apiKey] });

    actor.send({ type: 'unit.loaded', unitDefinition: withSource('async_bulk') });
    expect(actor.getSnapshot().context.apiKeysBySourceId).toEqual({});
    actor.stop();
  });
});

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

const deferred = <T>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('sourcesStateMachine when a reload replaces the source its flyout shows', () => {
  const withSource = (type: SourceType, supportedTelemetry?: Telemetry): Unit =>
    withUnitSources(createDefaultUnit(), [
      createUnitSource({ id: 'src', name: 'src', type, supportedTelemetry }),
    ]);
  const privileges = (canCreate: boolean): SourceApiKeyPrivileges => ({
    canCreate,
    failure: canCreate ? 'none' : 'cluster',
  });
  const revealed: RevealedApiKey = { ...apiKey, id: 'key-new', encoded: 'synthetic-encoded' };

  const start = (unitDefinition: Unit) => {
    const loads: Array<{ type: string; result: Deferred<LoadApiKeysOutput> }> = [];
    const generates: Array<Deferred<GenerateApiKeyOutput>> = [];
    const [source] = getConfiguredSources(unitDefinition);
    const implementations = createSourcesMachineImplementations({
      apiKeyGenerationDeps: {} as unknown as SourceApiKeyGenerationDeps,
      toasts: coreMock.createStart().notifications.toasts,
      loadSourceEnvironment: async () => sourceEnvironment,
    });
    const actor = createActor(
      sourcesStateMachine.provide({
        ...implementations,
        actors: {
          ...implementations.actors,
          loadApiKeys: fromPromise(({ input }) => {
            const result = deferred<LoadApiKeysOutput>();
            loads.push({ type: input.source.type, result });
            return result.promise;
          }),
          generateApiKey: fromPromise(() => {
            const result = deferred<GenerateApiKeyOutput>();
            generates.push(result);
            return result.promise;
          }),
        },
      }),
      {
        input: {
          unitDefinition,
          metadataBySourceId: { src: createRuntimeMetadata(source, sourceEnvironment) },
          sourceEnvironment,
          parentRef: createActor(createMachine({})),
        },
      }
    );
    actor.start();
    return { actor, loads, generates };
  };

  const isClosed = (actor: ReturnType<typeof start>['actor']) =>
    actor.getSnapshot().matches({ flyout: 'closed' });

  it('closes the flyout and ignores the old keys and privileges that arrive late', async () => {
    const { actor, loads } = start(withSource('otlp'));
    actor.send({ type: 'source.view', sourceId: 'src' });
    expect(loads).toHaveLength(1);

    actor.send({ type: 'unit.loaded', unitDefinition: withSource('async_bulk') });
    loads[0].result.resolve({ sourceId: 'src', apiKeys: [apiKey], privileges: privileges(true) });
    await flush();

    const { context } = actor.getSnapshot();
    expect(isClosed(actor)).toBe(true);
    expect(context.selectedSourceId).toBeUndefined();
    expect(context.apiKeysBySourceId).toEqual({});
    expect(context.apiKeyPrivileges).toBeUndefined();
    expect(context.metadataBySourceId.src.endpoint).toBe(
      'https://managed.example.test/sources/elasticsearch/src/_bulk'
    );
    actor.stop();
  });

  it('loads the keys and privileges of the new source when it is opened again', async () => {
    const { actor, loads } = start(withSource('otlp'));
    actor.send({ type: 'source.view', sourceId: 'src' });
    actor.send({ type: 'unit.loaded', unitDefinition: withSource('async_bulk') });
    loads[0].result.resolve({ sourceId: 'src', apiKeys: [apiKey], privileges: privileges(true) });
    await flush();

    actor.send({ type: 'source.view', sourceId: 'src' });
    expect(loads.map(({ type }) => type)).toEqual(['otlp', 'async_bulk']);
    loads[1].result.resolve({ sourceId: 'src', apiKeys: [], privileges: privileges(false) });
    await flush();

    const { context } = actor.getSnapshot();
    expect(actor.getSnapshot().matches({ flyout: 'ready' })).toBe(true);
    expect(context.apiKeysBySourceId.src).toEqual([]);
    expect(context.apiKeyPrivileges?.canCreate).toBe(false);
    actor.stop();
  });

  it('clears the revealed key and the pending state of a ready flyout whose type changes', async () => {
    const { actor, loads, generates } = start(withSource('otlp'));
    actor.send({ type: 'source.view', sourceId: 'src' });
    loads[0].result.resolve({ sourceId: 'src', apiKeys: [], privileges: privileges(true) });
    await flush();
    actor.send({ type: 'apiKey.generate', sourceId: 'src' });
    generates[0].resolve({ sourceId: 'src', apiKey: revealed });
    await flush();
    expect(actor.getSnapshot().context.revealedApiKey?.id).toBe('key-new');
    actor.send({ type: 'apiKey.delete', sourceId: 'src', apiKeyId: 'key-new' });
    expect(actor.getSnapshot().context.pendingApiKeyId).toBe('key-new');

    actor.send({ type: 'unit.loaded', unitDefinition: withSource('async_bulk') });

    const { context } = actor.getSnapshot();
    expect(isClosed(actor)).toBe(true);
    expect(context.revealedApiKey).toBeUndefined();
    expect(context.pendingApiKeyId).toBeUndefined();
    expect(context.apiKeyError).toBeUndefined();
    expect(context.apiKeysBySourceId).toEqual({});
    actor.stop();
  });

  it('ignores a key generated for the old type that completes after the replacement', async () => {
    const { actor, loads, generates } = start(withSource('otlp'));
    actor.send({ type: 'source.view', sourceId: 'src' });
    loads[0].result.resolve({ sourceId: 'src', apiKeys: [], privileges: privileges(true) });
    await flush();
    actor.send({ type: 'apiKey.generate', sourceId: 'src' });

    actor.send({ type: 'unit.loaded', unitDefinition: withSource('async_bulk') });
    generates[0].resolve({ sourceId: 'src', apiKey: revealed });
    await flush();

    const { context } = actor.getSnapshot();
    expect(isClosed(actor)).toBe(true);
    expect(context.revealedApiKey).toBeUndefined();
    expect(context.apiKeysBySourceId).toEqual({});
    actor.stop();
  });

  it('closes the flyout when the source is removed while its keys load', async () => {
    const { actor, loads } = start(withSource('otlp'));
    actor.send({ type: 'source.view', sourceId: 'src' });

    actor.send({ type: 'unit.loaded', unitDefinition: createDefaultUnit() });
    loads[0].result.resolve({ sourceId: 'src', apiKeys: [apiKey], privileges: privileges(true) });
    await flush();

    const { context } = actor.getSnapshot();
    expect(isClosed(actor)).toBe(true);
    expect(context.apiKeysBySourceId).toEqual({});
    expect(context.apiKeyPrivileges).toBeUndefined();
    actor.stop();
  });

  it.each([
    ['the same source', undefined],
    ['a source whose signals changed', ['logs', 'traces'] as Telemetry],
  ])('keeps the flyout and applies the keys that load for %s', async (_name, signals) => {
    const { actor, loads } = start(withSource('otlp', ['logs']));
    actor.send({ type: 'source.view', sourceId: 'src' });

    actor.send({ type: 'unit.loaded', unitDefinition: withSource('otlp', signals ?? ['logs']) });
    loads[0].result.resolve({ sourceId: 'src', apiKeys: [apiKey], privileges: privileges(true) });
    await flush();

    const { context } = actor.getSnapshot();
    expect(actor.getSnapshot().matches({ flyout: 'ready' })).toBe(true);
    expect(context.selectedSourceId).toBe('src');
    expect(context.apiKeysBySourceId.src).toEqual([apiKey]);
    expect(context.apiKeyPrivileges?.canCreate).toBe(true);
    expect(context.metadataBySourceId.src.endpoints.map(({ id }) => id)).toEqual(
      signals ?? ['logs']
    );
    actor.stop();
  });
});
