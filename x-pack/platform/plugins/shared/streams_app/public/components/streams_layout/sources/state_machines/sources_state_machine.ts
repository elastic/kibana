/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPlaceholderFor } from '@kbn/xstate-utils';
import type { CoreStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { collectUnitComponentIds } from '@kbn/streams-schema';
import { and, assign, fromPromise, sendTo, setup, stateIn } from 'xstate';
import type { ActionArgs, ActorRefFrom, AnyActorRef, MachineImplementationsFrom } from 'xstate';
import {
  createSourceApiKeyServices,
  type SourceApiKeyGenerationDeps,
  type SourceApiKeyPrivileges,
  type SourceApiKeyServices,
} from '../source_api_keys';
import type { SourceEnvironmentLoader } from '../source_environment';
import {
  connectedDestinationLabels,
  createRuntimeMetadata,
  createSourceViewModel,
  createUnitSource,
  getConfiguredSources,
  getUnitSources,
  telemetryForSelectedSignals,
  toConfiguredSource,
  withUnitSources,
} from '../source_models';
import { canSubmitSourceForm, type SourceCreationFormData } from '../source_form';
import { createSourceId, getAvailableSourceTypes, type SourceEnvironment } from '../source_helpers';
import { notifyUnitUpdated } from '../../notify_unit_updated';
import { getFormattedError } from '../../../../util/errors';
import { removeComponentFromPipelines } from '../../../../services/unit_connections';
import { draftComponentId, withReservedComponents } from '../../../../services/unit_pipeline';
import type { Unit } from '../../../../services/unit_repository';
import type {
  ConfiguredSource,
  RevealedApiKey,
  SourceApiKey,
  SourceRuntimeMetadata,
  SourceType,
  SourceViewModel,
} from '../types';

type ApiKeyOperation = 'load' | 'generate' | 'delete' | 'persist';

interface ApiKeyError {
  operation: ApiKeyOperation;
  sourceId: string;
  message: string;
}

export interface LoadApiKeysOutput {
  sourceId: string;
  apiKeys: SourceApiKey[];
  privileges: SourceApiKeyPrivileges;
}

export interface GenerateApiKeyOutput {
  sourceId: string;
  apiKey: RevealedApiKey;
}

export interface DeleteApiKeyOutput {
  sourceId: string;
  apiKeyId: string;
}

export interface SourcesParentEvent {
  type: 'unit.changed';
  unitDefinition: Unit;
  sourceIds: string[];
  intent: 'create' | 'delete';
}

export interface SourcesStateInput {
  unitDefinition: Unit;
  metadataBySourceId: Record<string, SourceRuntimeMetadata>;
  apiKeysBySourceId?: Record<string, SourceApiKey[]>;
  sourceEnvironment?: SourceEnvironment;
  parentRef: AnyActorRef;
  stageOnMap?: boolean;
}

/** The source staged from a submitted create form. */
export interface SourceCreationContext {
  createdSource?: SourceViewModel;
}

export interface SourcesStateContext {
  unitDefinition: Unit;
  persistedUnitDefinition: Unit;
  metadataBySourceId: Record<string, SourceRuntimeMetadata>;
  apiKeysBySourceId: Record<string, SourceApiKey[]>;
  sourceEnvironment: SourceEnvironment;
  availableSourceTypes: SourceType[];
  creationContext?: SourceCreationContext;
  revealedApiKey?: RevealedApiKey;
  apiKeyPrivileges?: SourceApiKeyPrivileges;
  apiKeyError?: ApiKeyError;
  sourceEnvironmentError?: string;
  selectedSourceId?: string;
  pendingApiKeyId?: string;
  hasReceivedUnit: boolean;
  parentRef: AnyActorRef;
  stageOnMap?: boolean;
}

const getReservedUnitDefinition = ({
  unitDefinition,
  persistedUnitDefinition,
}: Pick<SourcesStateContext, 'unitDefinition' | 'persistedUnitDefinition'>): Unit =>
  withReservedComponents(unitDefinition, persistedUnitDefinition);

export type SourcesStateEvent =
  | { type: 'unit.loaded'; unitDefinition: Unit; persistedUnitDefinition?: Unit }
  | { type: 'unit.staged' }
  | { type: 'unit.save.started' }
  | { type: 'unit.save.finished' }
  | {
      type: 'unit.persisted';
      sourceIds: string[];
      unitDefinition: Unit;
      persistedUnitDefinition?: Unit;
    }
  | {
      type: 'unit.persistenceFailed';
      sourceIds: string[];
      unitDefinition: Unit;
      persistedUnitDefinition?: Unit;
      message: string;
      intent: 'create' | 'delete';
    }
  | { type: 'source.create'; formData: SourceCreationFormData }
  | { type: 'source.delete'; sourceId: string }
  | { type: 'source.deleteMany'; sourceIds: string[] }
  | { type: 'source.view'; sourceId: string }
  | { type: 'apiKey.draftExpired'; apiKeyIds: string[] }
  | { type: 'apiKey.generate'; sourceId: string }
  | { type: 'apiKey.delete'; sourceId: string; apiKeyId: string }
  | { type: 'create.done' }
  | { type: 'create.cancel' }
  | { type: 'modal.openCreate' }
  | { type: 'modal.closeCreate' }
  | { type: 'flyout.close' }
  | { type: 'xstate.done.actor.loadSourceEnvironment'; output: SourceEnvironment }
  | { type: 'xstate.error.actor.loadSourceEnvironment'; error: unknown }
  | { type: 'xstate.done.actor.loadSourceApiKeys'; output: LoadApiKeysOutput }
  | {
      type:
        | 'xstate.done.actor.generateCreatedSourceApiKey'
        | 'xstate.done.actor.generateViewedSourceApiKey';
      output: GenerateApiKeyOutput;
    }
  | { type: 'xstate.done.actor.deleteSourceApiKey'; output: DeleteApiKeyOutput }
  | {
      type:
        | 'xstate.error.actor.loadSourceApiKeys'
        | 'xstate.error.actor.generateCreatedSourceApiKey'
        | 'xstate.error.actor.generateViewedSourceApiKey'
        | 'xstate.error.actor.deleteSourceApiKey';
      error: unknown;
    };

const getErrorMessage = (error: unknown): string => getFormattedError(error).message;

const hasSource = (unitDefinition: Unit, sourceId: string): boolean =>
  getUnitSources(unitDefinition).some(({ id }) => id === sourceId);

const withoutKey = <T>(record: Record<string, T>, key: string): Record<string, T> => {
  const next = { ...record };
  delete next[key];
  return next;
};

const withoutKeys = <T>(record: Record<string, T>, keys: ReadonlySet<string>): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([key]) => !keys.has(key)));

const removeSourcesFromContext = (
  context: Pick<
    SourcesStateContext,
    'unitDefinition' | 'metadataBySourceId' | 'apiKeysBySourceId' | 'selectedSourceId'
  >,
  sourceIds: readonly string[]
) => {
  const removed = new Set(sourceIds);
  const unitDefinition = [...removed].reduce(
    (unit, sourceId) => removeComponentFromPipelines(unit, sourceId),
    withUnitSources(
      context.unitDefinition,
      getUnitSources(context.unitDefinition).filter(({ id }) => !removed.has(id))
    )
  );
  return {
    unitDefinition,
    metadataBySourceId: withoutKeys(context.metadataBySourceId, removed),
    apiKeysBySourceId: withoutKeys(context.apiKeysBySourceId, removed),
    selectedSourceId:
      context.selectedSourceId && removed.has(context.selectedSourceId)
        ? undefined
        : context.selectedSourceId,
  };
};

const pruneBySourceIds = <T>(
  record: Record<string, T>,
  sourceIds: ReadonlySet<string>
): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([sourceId]) => sourceIds.has(sourceId)));

const rebuildSourceSidecars = (
  context: Pick<
    SourcesStateContext,
    'metadataBySourceId' | 'apiKeysBySourceId' | 'sourceEnvironment' | 'selectedSourceId'
  >,
  unitDefinition: Unit
) => {
  const configuredSources = getConfiguredSources(unitDefinition);
  const sourceIds = new Set(configuredSources.map(({ id }) => id));
  const destinationLabels = connectedDestinationLabels(unitDefinition);
  return {
    unitDefinition,
    metadataBySourceId: Object.fromEntries(
      configuredSources.map((source) => [
        source.id,
        {
          ...(context.metadataBySourceId[source.id] ??
            createRuntimeMetadata(source, context.sourceEnvironment)),
          destinations: destinationLabels[source.id] ?? [],
        },
      ])
    ),
    apiKeysBySourceId: pruneBySourceIds(context.apiKeysBySourceId, sourceIds),
    selectedSourceId:
      context.selectedSourceId && sourceIds.has(context.selectedSourceId)
        ? context.selectedSourceId
        : undefined,
  };
};

const dismissCreateTransitions = [
  {
    guard: stateIn('#configurationFailed'),
    target: '#configuringIdle',
    actions: 'clearFailedCreate' as const,
  },
  { target: '#configuringIdle', actions: 'clearCreate' as const },
];

const viewedSourceApiKeyTransitions = {
  'apiKey.generate': {
    guard: 'targetsViewedSource' as const,
    target: 'apiKey.generating' as const,
    actions: 'clearApiKeyResult' as const,
  },
  'apiKey.delete': {
    guard: 'targetsViewedSource' as const,
    target: 'apiKey.deleting' as const,
    actions: 'setPendingApiKey' as const,
  },
};

const unavailableApiKeyPrivileges: SourceApiKeyPrivileges = {
  canCreate: false,
  failure: 'cluster',
};

const createLoadApiKeysActor = ({ services }: { services: SourceApiKeyServices }) =>
  fromPromise(
    async ({ input }: { input: { source: ConfiguredSource } }): Promise<LoadApiKeysOutput> => {
      const [privileges, apiKeys] = await Promise.all([
        services.checkPrivileges(input.source).catch(() => unavailableApiKeyPrivileges),
        services.load(input.source.id),
      ]);

      return {
        sourceId: input.source.id,
        apiKeys,
        privileges,
      };
    }
  );

const createGenerateApiKeyActor = ({ services }: { services: SourceApiKeyServices }) =>
  fromPromise(
    async ({
      input: { source, draftParent },
    }: {
      input: { source: ConfiguredSource; draftParent?: AnyActorRef };
    }): Promise<GenerateApiKeyOutput> => {
      const sourceId = source.id;
      draftParent?.send({ type: 'source.draftKeyRequested', sourceId });
      let apiKeyId: string | undefined;
      try {
        const apiKey = await services.generate(source, Boolean(draftParent));
        apiKeyId = apiKey.id;
        return { sourceId, apiKey };
      } finally {
        // The key request can finish after its flyout closes.
        draftParent?.send({ type: 'source.draftKeyReceived', sourceId, apiKeyId });
      }
    }
  );

const createDeleteApiKeyActor = ({ services }: { services: SourceApiKeyServices }) =>
  fromPromise(
    async ({
      input: { sourceId, apiKeyId, draftParent },
    }: {
      input: DeleteApiKeyOutput & { draftParent?: AnyActorRef };
    }): Promise<DeleteApiKeyOutput> => {
      draftParent?.send({ type: 'source.draftKeyRequested', sourceId });
      try {
        await services.delete(sourceId, apiKeyId);
        draftParent?.send({ type: 'source.draftKeyDeleted', sourceId, apiKeyId });
        return { sourceId, apiKeyId };
      } finally {
        draftParent?.send({ type: 'source.draftKeyReceived', sourceId });
      }
    }
  );

export const sourcesStateMachine = setup({
  types: {
    input: {} as SourcesStateInput,
    context: {} as SourcesStateContext,
    events: {} as SourcesStateEvent,
  },
  actors: {
    loadSourceEnvironment: fromPromise(async (): Promise<SourceEnvironment> => ({})),
    loadApiKeys: getPlaceholderFor(createLoadApiKeysActor),
    generateApiKey: getPlaceholderFor(createGenerateApiKeyActor),
    deleteApiKey: getPlaceholderFor(createDeleteApiKeyActor),
  },
  actions: {
    notifySourceCreated: getPlaceholderFor(createNotifySourceCreatedAction),
    notifySourceDeleted: getPlaceholderFor(createNotifySourceDeletedAction),
    notifySourceEnvironmentError: getPlaceholderFor(createNotifySourceEnvironmentErrorAction),
    storeSourceEnvironment: assign(({ context, event }) => {
      if (event.type !== 'xstate.done.actor.loadSourceEnvironment') {
        return {};
      }
      const sourceEnvironment = event.output;
      const availableSourceTypes = getAvailableSourceTypes(sourceEnvironment);
      return {
        sourceEnvironment,
        sourceEnvironmentError: undefined,
        availableSourceTypes,
        metadataBySourceId: Object.fromEntries(
          getConfiguredSources(context.unitDefinition).map((source) => {
            const resolvedMetadata = createRuntimeMetadata(source, sourceEnvironment);
            return [
              source.id,
              {
                ...context.metadataBySourceId[source.id],
                endpoint: resolvedMetadata.endpoint,
                endpoints: resolvedMetadata.endpoints,
                destinations:
                  context.metadataBySourceId[source.id]?.destinations ??
                  resolvedMetadata.destinations,
              },
            ];
          })
        ),
      };
    }),
    storeSourceEnvironmentError: assign(({ event }) =>
      event.type === 'xstate.error.actor.loadSourceEnvironment'
        ? { sourceEnvironmentError: getErrorMessage(event.error) }
        : {}
    ),
    syncLoadedUnit: assign(({ context, event }) => {
      if (event.type !== 'unit.loaded' && event.type !== 'unit.persisted') {
        return {};
      }
      const sidecars = rebuildSourceSidecars(context, event.unitDefinition);
      const sourceIds = new Set(getConfiguredSources(event.unitDefinition).map(({ id }) => id));
      return {
        ...sidecars,
        persistedUnitDefinition: event.persistedUnitDefinition ?? event.unitDefinition,
        hasReceivedUnit: true,
        creationContext: context.creationContext?.createdSource
          ? {
              createdSource: sourceIds.has(context.creationContext.createdSource.id)
                ? context.creationContext.createdSource
                : undefined,
            }
          : context.creationContext,
      };
    }),
    clearCreate: assign({
      creationContext: undefined,
      revealedApiKey: undefined,
      apiKeyError: undefined,
    }),
    clearFailedCreate: assign(({ context }) => {
      const sourceId = context.creationContext?.createdSource?.id;
      if (!sourceId || context.apiKeyError?.operation !== 'persist') {
        return {
          creationContext: undefined,
          revealedApiKey: undefined,
          apiKeyError: undefined,
        };
      }
      return {
        unitDefinition: withUnitSources(
          context.unitDefinition,
          getUnitSources(context.unitDefinition).filter(({ id }) => id !== sourceId)
        ),
        metadataBySourceId: withoutKey(context.metadataBySourceId, sourceId),
        apiKeysBySourceId: withoutKey(context.apiKeysBySourceId, sourceId),
        creationContext: undefined,
        revealedApiKey: undefined,
        apiKeyError: undefined,
      };
    }),
    stageCreatedSource: assign(({ context, event }) => {
      if (event.type !== 'source.create') {
        return {};
      }
      const { sourceType: type, sourceName, signals } = event.formData;
      const name = sourceName.trim();
      const allocatedId = createSourceId({
        name,
        existingIds: collectUnitComponentIds(getReservedUnitDefinition(context).unit),
      });
      const id = context.stageOnMap ? draftComponentId(allocatedId) : allocatedId;
      const unitSource = createUnitSource({
        id,
        name,
        type,
        supportedTelemetry: telemetryForSelectedSignals(type, signals),
      });
      const source = toConfiguredSource(unitSource);
      if (!source) {
        return {};
      }
      const metadata = createRuntimeMetadata(source, context.sourceEnvironment);
      return {
        creationContext: {
          createdSource: {
            ...source,
            ...metadata,
            apiKeys: [],
          },
        },
        unitDefinition: withUnitSources(context.unitDefinition, [
          ...getUnitSources(context.unitDefinition).filter(
            ({ id: sourceId }) => sourceId !== unitSource.id
          ),
          unitSource,
        ]),
        metadataBySourceId: {
          ...context.metadataBySourceId,
          [source.id]: metadata,
        },
        apiKeyError: undefined,
      };
    }),
    notifyParentCreate: sendTo(
      ({ context }) => context.parentRef,
      ({ context }): SourcesParentEvent => {
        const sourceId = context.creationContext?.createdSource?.id;
        if (!sourceId) {
          throw new Error('Expected a created source');
        }
        return {
          type: 'unit.changed',
          unitDefinition: context.unitDefinition,
          sourceIds: [sourceId],
          intent: 'create',
        };
      }
    ),
    deleteSource: assign(({ context, event }) => {
      if (event.type !== 'source.delete') {
        return {};
      }
      return removeSourcesFromContext(context, [event.sourceId]);
    }),
    deleteSources: assign(({ context, event }) => {
      if (event.type !== 'source.deleteMany') {
        return {};
      }
      return removeSourcesFromContext(context, event.sourceIds);
    }),
    notifyParentDelete: sendTo(
      ({ context }) => context.parentRef,
      ({ context, event }): SourcesParentEvent => {
        if (event.type !== 'source.delete') {
          throw new Error('Expected source.delete');
        }
        return {
          type: 'unit.changed',
          unitDefinition: context.unitDefinition,
          sourceIds: [event.sourceId],
          intent: 'delete',
        };
      }
    ),
    notifyParentDeleteMany: sendTo(
      ({ context }) => context.parentRef,
      ({ context, event }): SourcesParentEvent => {
        if (event.type !== 'source.deleteMany' || event.sourceIds.length === 0) {
          throw new Error('Expected sources to delete');
        }
        return {
          type: 'unit.changed',
          unitDefinition: context.unitDefinition,
          sourceIds: event.sourceIds,
          intent: 'delete',
        };
      }
    ),
    selectViewedSource: assign({
      selectedSourceId: ({ event }) => (event.type === 'source.view' ? event.sourceId : undefined),
      revealedApiKey: undefined,
      apiKeyPrivileges: undefined,
      apiKeyError: undefined,
    }),
    closeFlyout: assign({
      selectedSourceId: undefined,
      pendingApiKeyId: undefined,
      revealedApiKey: undefined,
      apiKeyPrivileges: undefined,
      apiKeyError: undefined,
    }),
    clearApiKeyResult: assign({
      revealedApiKey: undefined,
      apiKeyError: undefined,
    }),
    setPendingApiKey: assign({
      pendingApiKeyId: ({ event }) => (event.type === 'apiKey.delete' ? event.apiKeyId : undefined),
      apiKeyError: undefined,
    }),
    storeLoadedApiKeys: assign(({ context, event }) => {
      if (event.type !== 'xstate.done.actor.loadSourceApiKeys') {
        return {};
      }
      const { sourceId, apiKeys, privileges } = event.output;
      if (context.selectedSourceId !== sourceId || !hasSource(context.unitDefinition, sourceId)) {
        return {};
      }
      return {
        apiKeysBySourceId: { ...context.apiKeysBySourceId, [sourceId]: apiKeys },
        apiKeyPrivileges: privileges,
        apiKeyError: undefined,
      };
    }),
    clearExpiredDraftKeys: assign(({ context, event }) => {
      if (event.type !== 'apiKey.draftExpired') {
        return {};
      }
      const expiredIds = new Set(event.apiKeyIds);
      const keep = ({ id }: SourceApiKey) => !expiredIds.has(id);
      const createdSource = context.creationContext?.createdSource;
      return {
        revealedApiKey:
          context.revealedApiKey && keep(context.revealedApiKey)
            ? context.revealedApiKey
            : undefined,
        apiKeysBySourceId: Object.fromEntries(
          Object.entries(context.apiKeysBySourceId).map(([id, keys]) => [id, keys.filter(keep)])
        ),
        creationContext: createdSource
          ? {
              ...context.creationContext,
              createdSource: { ...createdSource, apiKeys: createdSource.apiKeys.filter(keep) },
            }
          : context.creationContext,
      };
    }),
    storeGeneratedApiKey: assign(({ context, event }) => {
      if (
        event.type !== 'xstate.done.actor.generateCreatedSourceApiKey' &&
        event.type !== 'xstate.done.actor.generateViewedSourceApiKey'
      ) {
        return {};
      }
      const { sourceId, apiKey } = event.output;
      if (!hasSource(context.unitDefinition, sourceId)) {
        return {};
      }
      const publicApiKey = {
        id: apiKey.id,
        name: apiKey.name,
        createdAt: apiKey.createdAt,
      };
      const createdSource = context.creationContext?.createdSource;
      return {
        apiKeysBySourceId: {
          ...context.apiKeysBySourceId,
          [sourceId]: [...(context.apiKeysBySourceId[sourceId] ?? []), publicApiKey],
        },
        revealedApiKey: apiKey,
        apiKeyError: undefined,
        creationContext: context.creationContext
          ? {
              ...context.creationContext,
              createdSource:
                createdSource?.id === sourceId
                  ? {
                      ...createdSource,
                      apiKeys: [...createdSource.apiKeys, publicApiKey],
                    }
                  : createdSource,
            }
          : context.creationContext,
      };
    }),
    storeDeletedApiKey: assign(({ context, event }) => {
      if (event.type !== 'xstate.done.actor.deleteSourceApiKey') {
        return {};
      }
      const { sourceId, apiKeyId } = event.output;
      if (context.selectedSourceId !== sourceId || !hasSource(context.unitDefinition, sourceId)) {
        return { pendingApiKeyId: undefined };
      }
      return {
        apiKeysBySourceId: {
          ...context.apiKeysBySourceId,
          [sourceId]: (context.apiKeysBySourceId[sourceId] ?? []).filter(
            ({ id }) => id !== apiKeyId
          ),
        },
        pendingApiKeyId: undefined,
        apiKeyError: undefined,
      };
    }),
    storeLoadError: assign(({ context, event }) => {
      if (event.type !== 'xstate.error.actor.loadSourceApiKeys') {
        return {};
      }
      const sourceId = context.selectedSourceId;
      return sourceId
        ? {
            apiKeyError: {
              operation: 'load' as const,
              sourceId,
              message: getErrorMessage(event.error),
            },
          }
        : {};
    }),
    storeGenerateError: assign(({ context, event }) => {
      if (
        event.type !== 'xstate.error.actor.generateCreatedSourceApiKey' &&
        event.type !== 'xstate.error.actor.generateViewedSourceApiKey'
      ) {
        return {};
      }
      const sourceId = context.creationContext?.createdSource?.id ?? context.selectedSourceId;
      return sourceId
        ? {
            revealedApiKey: undefined,
            apiKeyError: {
              operation: 'generate' as const,
              sourceId,
              message: getErrorMessage(event.error),
            },
          }
        : {};
    }),
    storeDeleteError: assign(({ context, event }) => {
      if (event.type !== 'xstate.error.actor.deleteSourceApiKey') {
        return {};
      }
      const sourceId = context.selectedSourceId;
      return sourceId
        ? {
            pendingApiKeyId: undefined,
            apiKeyError: {
              operation: 'delete' as const,
              sourceId,
              message: getErrorMessage(event.error),
            },
          }
        : {};
    }),
    storePersistenceError: assign(({ event }) => {
      if (event.type !== 'unit.persistenceFailed') {
        return {};
      }
      const sourceId = event.sourceIds[0];
      if (!sourceId) {
        return {};
      }
      return {
        unitDefinition: event.unitDefinition,
        persistedUnitDefinition: event.persistedUnitDefinition ?? event.unitDefinition,
        apiKeyError: {
          operation: 'persist' as const,
          sourceId,
          message: event.message,
        },
      };
    }),
    restoreUnitAfterPersistenceFailure: assign(({ context, event }) =>
      event.type === 'unit.persistenceFailed'
        ? {
            ...rebuildSourceSidecars(context, event.unitDefinition),
            persistedUnitDefinition: event.persistedUnitDefinition ?? event.unitDefinition,
          }
        : {}
    ),
  },
  guards: {
    canCreateSource: ({ context, event }) =>
      event.type === 'source.create' &&
      canSubmitSourceForm({
        formData: event.formData,
        unitDefinition: getReservedUnitDefinition(context),
        availableSourceTypes: context.availableSourceTypes,
      }),
    isCreatedSource: ({ context, event }) => {
      const createdSourceId = context.creationContext?.createdSource?.id;
      return (
        (event.type === 'unit.persisted' ||
          (event.type === 'unit.persistenceFailed' && event.intent === 'create')) &&
        createdSourceId !== undefined &&
        event.sourceIds.includes(createdSourceId)
      );
    },
    stagedSourceHasEndpoint: ({ context }) =>
      context.creationContext?.createdSource?.endpoint !== undefined,
    isCreatedSourceWithEndpoint: ({ context, event }) => {
      const createdSourceId = context.creationContext?.createdSource?.id;
      return (
        event.type === 'unit.persisted' &&
        createdSourceId !== undefined &&
        event.sourceIds.includes(createdSourceId) &&
        context.creationContext?.createdSource?.endpoint !== undefined
      );
    },
    loadedUnitRemovedViewedSource: ({ context, event }) =>
      (event.type === 'unit.loaded' || event.type === 'unit.persisted') &&
      Boolean(
        context.selectedSourceId &&
        !getConfiguredSources(event.unitDefinition).some(
          ({ id }) => id === context.selectedSourceId
        )
      ),
    targetsViewedSource: ({ context, event }) =>
      (event.type === 'apiKey.generate' || event.type === 'apiKey.delete') &&
      event.sourceId === context.selectedSourceId,
    deletesViewedSource: ({ context, event }) =>
      event.type === 'source.delete' && event.sourceId === context.selectedSourceId,
    hasSourcesToDelete: ({ event }) =>
      event.type === 'source.deleteMany' && event.sourceIds.length > 0,
    isDeletePersistenceFailure: ({ event }) =>
      event.type === 'unit.persistenceFailed' && event.intent === 'delete',
    unitSaveIsIdle: stateIn('#sourcesUnitSaveIdle'),
  },
}).createMachine({
  id: 'streamsSources',
  type: 'parallel',
  context: ({ input }) => ({
    unitDefinition: input.unitDefinition,
    persistedUnitDefinition: input.unitDefinition,
    metadataBySourceId: input.metadataBySourceId,
    apiKeysBySourceId: input.apiKeysBySourceId ?? {},
    sourceEnvironment: input.sourceEnvironment ?? {},
    availableSourceTypes: getAvailableSourceTypes(input.sourceEnvironment ?? {}),
    hasReceivedUnit: false,
    parentRef: input.parentRef,
    stageOnMap: input.stageOnMap,
  }),
  on: {
    'unit.loaded': { actions: 'syncLoadedUnit' },
    'apiKey.draftExpired': { actions: 'clearExpiredDraftKeys' },
    'unit.persisted': { actions: ['syncLoadedUnit', 'notifySourceDeleted'] },
    'unit.persistenceFailed': {
      guard: 'isDeletePersistenceFailure',
      actions: 'restoreUnitAfterPersistenceFailure',
    },
    'source.delete': {
      guard: 'unitSaveIsIdle',
      actions: ['deleteSource', 'notifyParentDelete'],
    },
    'source.deleteMany': {
      guard: and(['unitSaveIsIdle', 'hasSourcesToDelete']),
      actions: ['deleteSources', 'notifyParentDeleteMany'],
    },
  },
  states: {
    unitSave: {
      initial: 'idle',
      states: {
        idle: {
          id: 'sourcesUnitSaveIdle',
          on: {
            'unit.save.started': { target: 'saving' },
          },
        },
        saving: {
          on: {
            'unit.save.finished': { target: 'idle' },
          },
        },
      },
    },
    environment: {
      initial: 'loading',
      states: {
        loading: {
          invoke: {
            id: 'loadSourceEnvironment',
            src: 'loadSourceEnvironment',
            onDone: {
              target: 'ready',
              actions: 'storeSourceEnvironment',
            },
            onError: {
              target: 'unavailable',
              actions: ['storeSourceEnvironmentError', 'notifySourceEnvironmentError'],
            },
          },
        },
        ready: {},
        unavailable: {},
      },
    },
    configuring: {
      initial: 'idle',
      on: {
        'create.cancel': dismissCreateTransitions,
        'modal.closeCreate': dismissCreateTransitions,
      },
      states: {
        idle: {
          id: 'configuringIdle',
          on: {
            'modal.openCreate': {
              guard: 'unitSaveIsIdle',
              target: 'supplyingConfiguration',
              actions: 'clearCreate',
            },
          },
        },
        supplyingConfiguration: {
          on: {
            'source.create': {
              target: 'persisting',
              guard: and(['canCreateSource', 'unitSaveIsIdle']),
              actions: ['stageCreatedSource', 'notifyParentCreate'],
            },
          },
        },
        persisting: {
          on: {
            'unit.staged': [
              { guard: 'stagedSourceHasEndpoint', target: 'apiKey.generating' },
              { target: 'viewingEndpointInformation' },
            ],
            'unit.persisted': [
              {
                guard: 'isCreatedSourceWithEndpoint',
                target: 'apiKey.generating',
                actions: 'syncLoadedUnit',
              },
              {
                guard: 'isCreatedSource',
                target: 'viewingEndpointInformation',
                actions: ['syncLoadedUnit', 'notifySourceCreated'],
              },
            ],
            'unit.persistenceFailed': {
              guard: 'isCreatedSource',
              target: 'failed',
              actions: 'storePersistenceError',
            },
          },
        },
        apiKey: {
          initial: 'generating',
          states: {
            generating: {
              invoke: {
                id: 'generateCreatedSourceApiKey',
                src: 'generateApiKey',
                input: ({ context }) => {
                  if (!context.creationContext?.createdSource) {
                    throw new Error('Cannot generate an API key without a created source');
                  }
                  return {
                    source: context.creationContext.createdSource,
                    draftParent: context.stageOnMap ? context.parentRef : undefined,
                  };
                },
                onDone: {
                  target: '#configurationEndpointInformation',
                  actions: ['storeGeneratedApiKey', 'notifySourceCreated'],
                },
                onError: { target: '#configurationFailed', actions: 'storeGenerateError' },
              },
            },
          },
        },
        viewingEndpointInformation: {
          id: 'configurationEndpointInformation',
          on: {
            'create.done': { target: 'idle', actions: 'clearCreate' },
          },
        },
        failed: {
          id: 'configurationFailed',
          on: {
            'create.done': { target: 'idle', actions: 'clearFailedCreate' },
          },
        },
      },
    },
    flyout: {
      initial: 'closed',
      on: {
        'source.view': { target: '.loading', actions: 'selectViewedSource' },
        'flyout.close': { target: '.closed', actions: 'closeFlyout' },
        'modal.openCreate': { target: '.closed', actions: 'closeFlyout' },
        'source.delete': {
          guard: and(['deletesViewedSource', 'unitSaveIsIdle']),
          target: '.closed',
          actions: ['deleteSource', 'notifyParentDelete', 'closeFlyout'],
        },
        'unit.loaded': {
          guard: 'loadedUnitRemovedViewedSource',
          target: '.closed',
          actions: ['syncLoadedUnit', 'closeFlyout'],
        },
      },
      states: {
        closed: {},
        loading: {
          invoke: {
            id: 'loadSourceApiKeys',
            src: 'loadApiKeys',
            input: ({ context }) => {
              const source = getConfiguredSources(context.unitDefinition).find(
                ({ id }) => id === context.selectedSourceId
              );
              if (!source) {
                throw new Error('Cannot load API keys without a selected source');
              }
              return { source };
            },
            onDone: { target: 'ready', actions: 'storeLoadedApiKeys' },
            onError: { target: 'failed', actions: 'storeLoadError' },
          },
        },
        ready: {
          id: 'flyoutReady',
          on: viewedSourceApiKeyTransitions,
        },
        apiKey: {
          initial: 'generating',
          states: {
            generating: {
              invoke: {
                id: 'generateViewedSourceApiKey',
                src: 'generateApiKey',
                input: ({ context }) => {
                  const source = getConfiguredSources(context.unitDefinition).find(
                    ({ id }) => id === context.selectedSourceId
                  );
                  if (!source) {
                    throw new Error('Cannot generate an API key without a selected source');
                  }
                  return {
                    source,
                    draftParent:
                      context.stageOnMap && !hasSource(context.persistedUnitDefinition, source.id)
                        ? context.parentRef
                        : undefined,
                  };
                },
                onDone: {
                  target: '#flyoutReady',
                  actions: 'storeGeneratedApiKey',
                },
                onError: { target: '#flyoutFailed', actions: 'storeGenerateError' },
              },
            },
            deleting: {
              invoke: {
                id: 'deleteSourceApiKey',
                src: 'deleteApiKey',
                input: ({ context }) => {
                  if (!context.selectedSourceId || !context.pendingApiKeyId) {
                    throw new Error('Cannot delete an API key without its source and key IDs');
                  }
                  return {
                    sourceId: context.selectedSourceId,
                    apiKeyId: context.pendingApiKeyId,
                    draftParent:
                      context.stageOnMap &&
                      !hasSource(context.persistedUnitDefinition, context.selectedSourceId)
                        ? context.parentRef
                        : undefined,
                  };
                },
                onDone: {
                  target: '#flyoutReady',
                  actions: 'storeDeletedApiKey',
                },
                onError: { target: '#flyoutFailed', actions: 'storeDeleteError' },
              },
            },
          },
        },
        failed: {
          id: 'flyoutFailed',
          on: viewedSourceApiKeyTransitions,
        },
      },
    },
  },
});

export type SourcesActorRef = ActorRefFrom<typeof sourcesStateMachine>;

const sourceViewModelsByContext = new WeakMap<SourcesStateContext, SourceViewModel[]>();

export const getSourceViewModels = (context: SourcesStateContext): SourceViewModel[] => {
  const cachedSourceViewModels = sourceViewModelsByContext.get(context);
  if (cachedSourceViewModels) {
    return cachedSourceViewModels;
  }

  const { unitDefinition, metadataBySourceId, apiKeysBySourceId, sourceEnvironment } = context;
  const unitSources = getUnitSources(unitDefinition);
  const sourceViewModels = getConfiguredSources(unitDefinition).map((source) =>
    createSourceViewModel({
      source,
      metadata: metadataBySourceId[source.id] ?? createRuntimeMetadata(source, sourceEnvironment),
      apiKeys: apiKeysBySourceId[source.id] ?? [],
      supportedTelemetry: unitSources.find((unitSource) => unitSource.id === source.id)
        ?.supported_telemetry,
    })
  );
  sourceViewModelsByContext.set(context, sourceViewModels);
  return sourceViewModels;
};

type Toasts = CoreStart['notifications']['toasts'];

function createNotifySourceCreatedAction({ toasts }: { toasts: Toasts }) {
  return () => {
    toasts.addSuccess({
      title: i18n.translate('xpack.streams.sources.sourceCreatedSuccessTitle', {
        defaultMessage: 'New source configured',
      }),
    });
  };
}

function createNotifySourceDeletedAction({ toasts }: { toasts: Toasts }) {
  return ({ event }: { event: SourcesStateEvent }) => {
    if (event.type !== 'unit.persisted' || event.sourceIds.length === 0) {
      return;
    }
    const remainingSourceIds = new Set(
      getConfiguredSources(event.unitDefinition).map(({ id }) => id)
    );
    if (event.sourceIds.some((sourceId) => remainingSourceIds.has(sourceId))) {
      return;
    }
    notifyUnitUpdated(toasts);
  };
}

function createNotifySourceEnvironmentErrorAction({ toasts }: { toasts: Toasts }) {
  return ({ event }: ActionArgs<SourcesStateContext, SourcesStateEvent, SourcesStateEvent>) => {
    if (event.type !== 'xstate.error.actor.loadSourceEnvironment') {
      return;
    }
    toasts.addError(
      event.error instanceof Error ? event.error : new Error(getErrorMessage(event.error)),
      {
        title: i18n.translate('xpack.streams.sources.environmentRequestFailedTitle', {
          defaultMessage: 'Could not load source configuration',
        }),
      }
    );
  };
}

export const createSourcesMachineImplementations = ({
  apiKeyGenerationDeps,
  toasts,
  loadSourceEnvironment = async () => ({}),
}: {
  apiKeyGenerationDeps: SourceApiKeyGenerationDeps;
  toasts: Toasts;
  loadSourceEnvironment?: SourceEnvironmentLoader;
}): MachineImplementationsFrom<typeof sourcesStateMachine> => {
  const services = createSourceApiKeyServices(apiKeyGenerationDeps);
  return {
    actors: {
      loadSourceEnvironment: fromPromise(loadSourceEnvironment),
      loadApiKeys: createLoadApiKeysActor({ services }),
      generateApiKey: createGenerateApiKeyActor({ services }),
      deleteApiKey: createDeleteApiKeyActor({ services }),
    },
    actions: {
      notifySourceCreated: createNotifySourceCreatedAction({ toasts }),
      notifySourceDeleted: createNotifySourceDeletedAction({ toasts }),
      notifySourceEnvironmentError: createNotifySourceEnvironmentErrorAction({ toasts }),
    },
  };
};
