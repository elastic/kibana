/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPlaceholderFor } from '@kbn/xstate-utils';
import type { CoreStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { isHttpFetchError } from '@kbn/server-route-repository-client';
import {
  and,
  assign,
  enqueueActions,
  fromEventObservable,
  fromPromise,
  sendTo,
  setup,
  stateIn,
} from 'xstate';
import type { TimefilterHook } from '@kbn/data-plugin/public';
import type { TimeState } from '@kbn/es-query';
import { filter, map, startWith } from 'rxjs';
import type { ActorRefFrom, AnyActorRef, MachineImplementationsFrom } from 'xstate';
import {
  type ResolveUnitIndicesResponse,
  type ResolvedDestinationIndex,
} from '@kbn/streams-plugin/common';
import {
  collectUnitComponentIds,
  getSignalTargetsWritePatterns,
  type StreamsUnit,
} from '@kbn/streams-schema';
import { notifyUnitUpdated } from '../../notify_unit_updated';
import { createDestinationId } from '../destination_helpers';
import { canSubmitDestinationForm } from '../destination_form';
import {
  createUnitDestination,
  getConfiguredDestinations,
  getDestinationCreateSpec,
  getUnitDestinations,
  localElasticsearchCredentialName,
  toDestinationViewModel,
  toRemoteElasticsearchDestinationViewModel,
  toS3DestinationViewModel,
  withUnitDestinations,
} from '../destination_models';
import {
  createRemoteElasticsearchUnitDestination,
  remoteElasticsearchCredentialName,
} from '../remote_elasticsearch_destination_models';
import { createS3UnitDestination, s3CredentialNames } from '../s3_destination_models';
import {
  createDestinationApiKeyServices,
  type DestinationApiKey,
  type DestinationApiKeyGenerationDeps,
  type DestinationApiKeyServices,
} from '../destination_api_keys';
import type {
  DestinationCreationFormData,
  DestinationSignalTargets,
  DestinationViewModel,
} from '../types';
import type { DestinationIndexStatsTimeRange } from '../destination_index_stats';
import {
  createDestinationDetailMachineImplementations,
  destinationDetailStateMachine,
  type DestinationDetailActorRef,
} from './destination_detail_state_machine';
import { removeComponentFromPipelines } from '../../../../services/unit_connections';
import { withReservedComponents } from '../../../../services/unit_pipeline';
import type { Unit } from '../../../../services/unit_repository';
import { getFormattedError } from '../../../../util/errors';

export interface DestinationsParentEvent {
  type: 'unit.changed';
  unitDefinition: Unit;
  destinationIds: string[];
  intent: 'create' | 'delete';
  secrets?: StreamsUnit.Secrets;
  draftApiKeyPatterns?: string[];
}

/** The page time filter: the range at start, then each change and refresh from `timeState$`. */
export interface DestinationsTimeDeps {
  timeState: TimeState;
  timeState$: TimefilterHook['timeState$'];
}

export interface DestinationsStateInput {
  unitDefinition: Unit;
  parentRef: AnyActorRef;
  stageOnMap?: boolean;
}

export interface PendingDestination extends DestinationSignalTargets {
  id: string;
  /** API key write-role globs. */
  patterns: string[];
}

/** A submitted create form and what has been staged from it. */
export interface DestinationCreationContext {
  formData: DestinationCreationFormData;
  pendingDestination?: PendingDestination;
  /** Id of the key minted for the pending destination, revoked if the save fails. */
  pendingApiKeyId?: string;
  /** Encoded API key sent as a unit secret, never embedded in the unit. */
  pendingApiKey?: string;
  createdDestination?: DestinationViewModel;
}

export type ResolvedIndicesStatus = 'loading' | 'ready' | 'unavailable';

export interface LoadResolvedIndicesInput {
  timeRange: DestinationIndexStatsTimeRange;
}

export interface ResolvedIndicesError {
  message: string;
  /** Elasticsearch refused the lookup because the user lacks index privileges on the targets. */
  forbidden: boolean;
}

export interface DestinationsStateContext {
  unitDefinition: Unit;
  persistedUnitDefinition: Unit;
  /** Ids of destinations created on the Map since the last save, kept so a re-create cannot reuse their secrets. */
  draftDestinationIds: readonly string[];
  creationContext?: DestinationCreationContext;
  selectedDestinationId?: string;
  persistenceError?: string;
  apiKeyError?: string;
  hasReceivedUnit: boolean;
  parentRef: AnyActorRef;
  stageOnMap?: boolean;
  resolvedIndicesByDestination: ReadonlyMap<string, ResolvedDestinationIndex[]>;
  resolvedIndicesError?: ResolvedIndicesError;
  /** Spawned when a destination's details are first shown, stopped once nothing shows them. */
  destinationDetailRefs: ReadonlyMap<string, DestinationDetailActorRef>;
  /** Components showing each destination's details. */
  destinationDetailViewerIds: ReadonlyMap<string, ReadonlySet<string>>;
  /** The page time range, which the stats of every shown destination follow. */
  timeRange?: DestinationIndexStatsTimeRange;
}

const getReservedUnitDefinition = ({
  unitDefinition,
  persistedUnitDefinition,
}: Pick<DestinationsStateContext, 'unitDefinition' | 'persistedUnitDefinition'>): Unit =>
  withReservedComponents(unitDefinition, persistedUnitDefinition);

export type DestinationsStateEvent =
  | {
      type: 'unit.loaded';
      unitDefinition: Unit;
      persistedUnitDefinition?: Unit;
      draftDestinationIds?: readonly string[];
    }
  | { type: 'unit.staged' }
  | { type: 'unit.save.started' }
  | { type: 'unit.save.finished' }
  | {
      type: 'unit.persisted';
      destinationIds: string[];
      unitDefinition: Unit;
      persistedUnitDefinition?: Unit;
    }
  | {
      type: 'unit.persistenceFailed';
      destinationIds: string[];
      unitDefinition: Unit;
      persistedUnitDefinition?: Unit;
      message: string;
      intent: 'create' | 'delete';
    }
  | { type: 'destination.create'; formData: DestinationCreationFormData }
  | { type: 'destination.delete'; destinationId: string }
  | { type: 'destination.deleteMany'; destinationIds: string[] }
  | { type: 'destination.view'; destinationId: string }
  | { type: 'modal.openCreate' }
  | { type: 'modal.closeCreate' }
  | { type: 'flyout.close' }
  | { type: 'xstate.done.actor.prepareApiKey'; output: DestinationApiKey | undefined }
  | { type: 'xstate.error.actor.prepareApiKey'; error: unknown }
  | { type: 'resolvedIndices.reload' }
  | { type: 'xstate.done.actor.loadResolvedIndices'; output: ResolveUnitIndicesResponse }
  | { type: 'xstate.error.actor.loadResolvedIndices'; error: unknown }
  | { type: 'destinationDetail.show'; destinationId: string; viewerId: string }
  | { type: 'timefilter.changed'; timeRange: DestinationIndexStatsTimeRange }
  | { type: 'destinationDetail.hide'; destinationId: string; viewerId: string };

const allocateDestinationId = (context: DestinationsStateContext, name: string): string =>
  createDestinationId({
    name,
    existingIds: [
      ...collectUnitComponentIds(getReservedUnitDefinition(context).unit),
      ...context.draftDestinationIds,
    ],
  });

/** Values for the unit PUT `secrets`. The created node references them by credential name. */
const getCreateSecrets = (
  creationContext: DestinationCreationContext,
  destinationId: string
): StreamsUnit.Secrets | undefined => {
  const { formData } = creationContext;
  switch (formData.storageKind) {
    case 'external_storage': {
      const names = s3CredentialNames(destinationId);
      return {
        [names.accessKeyId]: formData.s3.accessKeyId.trim(),
        [names.secretAccessKey]: formData.s3.secretAccessKey.trim(),
      };
    }
    case 'remote_elasticsearch':
      return {
        [remoteElasticsearchCredentialName(destinationId)]:
          formData.remoteElasticsearch.apiKey.trim(),
      };
    case 'local_elasticsearch':
      return creationContext.pendingApiKey
        ? {
            [localElasticsearchCredentialName(destinationId)]: creationContext.pendingApiKey,
          }
        : undefined;
  }
};

const removeDestinationsFromContext = (
  context: Pick<DestinationsStateContext, 'unitDefinition' | 'selectedDestinationId'>,
  destinationIds: readonly string[]
) => {
  const removed = new Set(destinationIds);
  const unitDefinition = [...removed].reduce(
    (unit, destinationId) => removeComponentFromPipelines(unit, destinationId),
    withUnitDestinations(
      context.unitDefinition,
      getUnitDestinations(context.unitDefinition).filter(({ id }) => !removed.has(id))
    )
  );
  return {
    unitDefinition,
    selectedDestinationId:
      context.selectedDestinationId && removed.has(context.selectedDestinationId)
        ? undefined
        : context.selectedDestinationId,
  };
};

export const destinationsStateMachine = setup({
  types: {
    input: {} as DestinationsStateInput,
    context: {} as DestinationsStateContext,
    events: {} as DestinationsStateEvent,
  },
  actors: {
    prepareApiKey: getPlaceholderFor(createPrepareApiKeyActor),
    loadResolvedIndices: getPlaceholderFor(createLoadResolvedIndicesActor),
    watchTimefilter: getPlaceholderFor(createWatchTimefilterActor),
    destinationDetail: destinationDetailStateMachine,
  },
  actions: {
    notifyDestinationCreated: getPlaceholderFor(createNotifyDestinationCreatedAction),
    notifyDestinationDeleted: getPlaceholderFor(createNotifyDestinationDeletedAction),
    revokePendingDestinationApiKey: getPlaceholderFor(createRevokePendingDestinationApiKeyAction),
    notifyResolvedIndicesError: getPlaceholderFor(createNotifyResolvedIndicesErrorAction),
    storeResolvedIndices: assign(({ event }) => {
      if (event.type !== 'xstate.done.actor.loadResolvedIndices') {
        return {};
      }
      return {
        resolvedIndicesByDestination: new Map(
          Object.entries(event.output.destinations).map(([destinationId, { indices }]) => [
            destinationId,
            indices,
          ])
        ),
        resolvedIndicesError: undefined,
      };
    }),
    spawnDestinationDetail: assign(({ context, event, spawn }) => {
      if (event.type !== 'destinationDetail.show') {
        return {};
      }
      const { destinationId } = event;
      return {
        destinationDetailRefs: new Map(context.destinationDetailRefs).set(
          destinationId,
          spawn('destinationDetail', {
            id: `destinationDetail-${destinationId}`,
            input: {
              destinationId,
              indices: context.resolvedIndicesByDestination.get(destinationId) ?? [],
            },
          })
        ),
      };
    }),
    // Spawned while indices are resolving; the detail waits for `indices.update`.
    spawnPendingDestinationDetail: assign(({ context, event, spawn }) => {
      if (event.type !== 'destinationDetail.show') {
        return {};
      }
      const { destinationId } = event;
      return {
        destinationDetailRefs: new Map(context.destinationDetailRefs).set(
          destinationId,
          spawn('destinationDetail', {
            id: `destinationDetail-${destinationId}`,
            input: { destinationId },
          })
        ),
      };
    }),
    // Skips the assign for a known viewer, which would otherwise create a new context.
    addDestinationDetailViewer: enqueueActions(({ context, event, enqueue }) => {
      if (event.type !== 'destinationDetail.show') {
        return;
      }
      const { destinationId, viewerId } = event;
      const viewerIds = context.destinationDetailViewerIds.get(destinationId);
      if (viewerIds?.has(viewerId)) {
        return;
      }
      enqueue.assign({
        destinationDetailViewerIds: new Map(context.destinationDetailViewerIds).set(
          destinationId,
          new Set(viewerIds).add(viewerId)
        ),
      });
    }),
    requestIndexStats: enqueueActions(({ context, event, enqueue }) => {
      if (event.type !== 'destinationDetail.show' || !context.timeRange) {
        return;
      }
      const detailRef = context.destinationDetailRefs.get(event.destinationId);
      if (detailRef) {
        enqueue.sendTo(detailRef, { type: 'indexStats.request', timeRange: context.timeRange });
      }
    }),
    // A change that keeps the time range is a refresh, so the stats reload either way.
    updateTimeRange: enqueueActions(({ context, event, enqueue }) => {
      if (event.type !== 'timefilter.changed') {
        return;
      }
      const { timeRange } = event;
      enqueue.assign({ timeRange });
      for (const detailRef of context.destinationDetailRefs.values()) {
        enqueue.sendTo(detailRef, { type: 'indexStats.request', timeRange, refresh: true });
      }
    }),
    hideDestinationDetail: enqueueActions(({ context, event, enqueue }) => {
      if (event.type !== 'destinationDetail.hide') {
        return;
      }
      const { destinationId, viewerId } = event;
      if (!context.destinationDetailViewerIds.get(destinationId)?.has(viewerId)) {
        return;
      }
      const viewerIds = new Set(context.destinationDetailViewerIds.get(destinationId));
      viewerIds.delete(viewerId);
      const destinationDetailViewerIds = new Map(context.destinationDetailViewerIds);
      if (viewerIds.size > 0) {
        enqueue.assign({
          destinationDetailViewerIds: destinationDetailViewerIds.set(destinationId, viewerIds),
        });
        return;
      }
      destinationDetailViewerIds.delete(destinationId);
      const destinationDetailRefs = new Map(context.destinationDetailRefs);
      const detailRef = destinationDetailRefs.get(destinationId);
      if (detailRef) {
        enqueue.stopChild(detailRef);
        destinationDetailRefs.delete(destinationId);
      }
      enqueue.assign({ destinationDetailRefs, destinationDetailViewerIds });
    }),
    resetDestinationDetails: enqueueActions(({ context, enqueue }) => {
      for (const detailRef of context.destinationDetailRefs.values()) {
        enqueue.sendTo(detailRef, { type: 'indices.reset' });
      }
    }),
    updateDestinationDetails: enqueueActions(({ context, enqueue }) => {
      const destinationIds = new Set(
        getUnitDestinations(context.unitDefinition).map(({ id }) => id)
      );
      const destinationDetailRefs = new Map<string, DestinationDetailActorRef>();
      const destinationDetailViewerIds = new Map(context.destinationDetailViewerIds);
      for (const [destinationId, detailRef] of context.destinationDetailRefs) {
        if (!destinationIds.has(destinationId)) {
          enqueue.stopChild(detailRef);
          destinationDetailViewerIds.delete(destinationId);
          continue;
        }
        destinationDetailRefs.set(destinationId, detailRef);
        enqueue.sendTo(detailRef, {
          type: 'indices.update',
          indices: context.resolvedIndicesByDestination.get(destinationId) ?? [],
        });
      }
      enqueue.assign({ destinationDetailRefs, destinationDetailViewerIds });
    }),
    // The previous indices are of another range or unit, so they aren't kept past a failed reload.
    storeResolvedIndicesError: assign(({ event }) =>
      event.type === 'xstate.error.actor.loadResolvedIndices'
        ? {
            resolvedIndicesByDestination: new Map(),
            resolvedIndicesError: {
              message: getFormattedError(event.error).message,
              forbidden: isHttpFetchError(event.error) && event.error.body?.statusCode === 403,
            },
          }
        : {}
    ),
    syncLoadedUnit: assign(({ context, event }) => {
      if (event.type !== 'unit.loaded' && event.type !== 'unit.persisted') {
        return {};
      }
      const destinationIds = new Set(
        getConfiguredDestinations(event.unitDefinition).map(({ id }) => id)
      );
      return {
        unitDefinition: event.unitDefinition,
        persistedUnitDefinition: event.persistedUnitDefinition ?? event.unitDefinition,
        draftDestinationIds: (event.type === 'unit.loaded' && event.draftDestinationIds) || [],
        hasReceivedUnit: true,
        persistenceError: undefined,
        selectedDestinationId:
          context.selectedDestinationId && destinationIds.has(context.selectedDestinationId)
            ? context.selectedDestinationId
            : undefined,
      };
    }),
    clearCreate: assign({
      creationContext: undefined,
      persistenceError: undefined,
      apiKeyError: undefined,
    }),
    storeCreationForm: assign(({ event }) =>
      event.type === 'destination.create'
        ? { creationContext: { formData: event.formData }, apiKeyError: undefined }
        : {}
    ),
    stageCreatedS3Destination: assign(({ context }) => {
      if (!context.creationContext) {
        return {};
      }
      const { destinationName, description, s3 } = context.creationContext.formData;
      const name = destinationName.trim();
      const id = allocateDestinationId(context, name);
      const node = createS3UnitDestination({
        id,
        name,
        description,
        region: s3.region.trim(),
        bucket: s3.bucket.trim(),
        prefix: s3.prefix.trim(),
      });
      return {
        creationContext: {
          ...context.creationContext,
          createdDestination: toS3DestinationViewModel(node),
        },
        unitDefinition: withUnitDestinations(context.unitDefinition, [
          ...getUnitDestinations(context.unitDefinition),
          node,
        ]),
        persistenceError: undefined,
        apiKeyError: undefined,
      };
    }),
    stageCreatedRemoteElasticsearchDestination: assign(({ context }) => {
      if (!context.creationContext) {
        return {};
      }
      const { destinationName, description, remoteElasticsearch } =
        context.creationContext.formData;
      const name = destinationName.trim();
      const id = allocateDestinationId(context, name);
      const node = createRemoteElasticsearchUnitDestination({
        id,
        name,
        description,
        ...remoteElasticsearch,
      });
      return {
        creationContext: {
          ...context.creationContext,
          createdDestination: toRemoteElasticsearchDestinationViewModel(node),
        },
        unitDefinition: withUnitDestinations(context.unitDefinition, [
          ...getUnitDestinations(context.unitDefinition),
          node,
        ]),
        persistenceError: undefined,
        apiKeyError: undefined,
      };
    }),
    assignPendingDestination: assign(({ context }) => {
      if (!context.creationContext) {
        return {};
      }
      const spec = getDestinationCreateSpec(context.creationContext.formData.elasticsearch);
      const pendingDestination: PendingDestination = {
        ...spec,
        id: allocateDestinationId(context, context.creationContext.formData.destinationName.trim()),
        patterns: getSignalTargetsWritePatterns(spec),
      };
      return {
        creationContext: { ...context.creationContext, pendingDestination },
        apiKeyError: undefined,
      };
    }),
    stageCreatedDestination: assign(({ context, event }) => {
      if (event.type !== 'xstate.done.actor.prepareApiKey' || !context.creationContext) {
        return {};
      }
      const { destinationName, description, storageKind } = context.creationContext.formData;
      const { pendingDestination } = context.creationContext;
      if (storageKind !== 'local_elasticsearch' || !pendingDestination) {
        return {};
      }
      const { id, signals, indexBySignal, writePatternsBySignal } = pendingDestination;
      const unitDestination = createUnitDestination({
        id,
        name: destinationName.trim(),
        description,
        signals,
        indexBySignal,
        writePatternsBySignal,
        apiKeyCredential: localElasticsearchCredentialName(id),
      });
      const createdDestination = toDestinationViewModel(unitDestination);
      if (!createdDestination) {
        return {};
      }
      const unitDefinition = withUnitDestinations(context.unitDefinition, [
        ...getUnitDestinations(context.unitDefinition).filter(
          (destination) => destination.id !== id
        ),
        unitDestination,
      ]);
      return {
        creationContext: {
          ...context.creationContext,
          pendingApiKeyId: event.output?.id,
          pendingApiKey: event.output?.encoded,
          createdDestination,
        },
        unitDefinition,
        persistenceError: undefined,
        apiKeyError: undefined,
      };
    }),
    storeApiKeyError: assign(({ event }) =>
      event.type === 'xstate.error.actor.prepareApiKey'
        ? { apiKeyError: getFormattedError(event.error).message }
        : {}
    ),
    notifyParentCreate: sendTo(
      ({ context }) => context.parentRef,
      ({ context }): DestinationsParentEvent => {
        const createdDestination = context.creationContext?.createdDestination;
        if (!context.creationContext || !createdDestination) {
          throw new Error('Expected a created destination');
        }
        return {
          type: 'unit.changed',
          unitDefinition: context.unitDefinition,
          destinationIds: [createdDestination.id],
          intent: 'create',
          secrets: getCreateSecrets(context.creationContext, createdDestination.id),
          ...(context.stageOnMap
            ? {
                draftApiKeyPatterns: context.creationContext.pendingDestination?.patterns,
              }
            : {}),
        };
      }
    ),
    deleteDestination: assign(({ context, event }) => {
      if (event.type !== 'destination.delete') {
        return {};
      }
      return removeDestinationsFromContext(context, [event.destinationId]);
    }),
    deleteDestinations: assign(({ context, event }) => {
      if (event.type !== 'destination.deleteMany') {
        return {};
      }
      return removeDestinationsFromContext(context, event.destinationIds);
    }),
    notifyParentDelete: sendTo(
      ({ context }) => context.parentRef,
      ({ context, event }): DestinationsParentEvent => {
        if (event.type !== 'destination.delete') {
          throw new Error('Expected destination.delete');
        }
        return {
          type: 'unit.changed',
          unitDefinition: context.unitDefinition,
          destinationIds: [event.destinationId],
          intent: 'delete',
        };
      }
    ),
    notifyParentDeleteMany: sendTo(
      ({ context }) => context.parentRef,
      ({ context, event }): DestinationsParentEvent => {
        if (event.type !== 'destination.deleteMany' || event.destinationIds.length === 0) {
          throw new Error('Expected destinations to delete');
        }
        return {
          type: 'unit.changed',
          unitDefinition: context.unitDefinition,
          destinationIds: event.destinationIds,
          intent: 'delete',
        };
      }
    ),
    selectViewedDestination: assign({
      selectedDestinationId: ({ event }) =>
        event.type === 'destination.view' ? event.destinationId : undefined,
      persistenceError: undefined,
    }),
    closeFlyout: assign({
      selectedDestinationId: undefined,
      persistenceError: undefined,
    }),
    storePersistenceError: assign(({ context, event }) =>
      event.type === 'unit.persistenceFailed'
        ? {
            unitDefinition: event.unitDefinition,
            persistedUnitDefinition: event.persistedUnitDefinition ?? event.unitDefinition,
            persistenceError: event.message,
            creationContext: context.creationContext
              ? {
                  ...context.creationContext,
                  pendingApiKey: undefined,
                  formData: {
                    ...context.creationContext.formData,
                    s3: {
                      ...context.creationContext.formData.s3,
                      accessKeyId: '',
                      secretAccessKey: '',
                    },
                    remoteElasticsearch: {
                      ...context.creationContext.formData.remoteElasticsearch,
                      apiKey: '',
                    },
                  },
                }
              : undefined,
          }
        : {}
    ),
    restoreUnitAfterPersistenceFailure: assign(({ event }) =>
      event.type === 'unit.persistenceFailed'
        ? {
            unitDefinition: event.unitDefinition,
            persistedUnitDefinition: event.persistedUnitDefinition ?? event.unitDefinition,
            persistenceError: event.message,
          }
        : {}
    ),
  },
  guards: {
    hasTimeRange: ({ context }) => context.timeRange !== undefined,
    hasDestinationDetail: ({ context, event }) =>
      event.type === 'destinationDetail.show' &&
      context.destinationDetailRefs.has(event.destinationId),
    canCreateDestination: ({ context, event }) =>
      event.type === 'destination.create' &&
      canSubmitDestinationForm({
        formData: event.formData,
        unitDefinition: getReservedUnitDefinition(context),
        reservedIds: context.draftDestinationIds,
      }),
    isCreatedDestination: ({ context, event }) => {
      const createdDestinationId = context.creationContext?.createdDestination?.id;
      return (
        (event.type === 'unit.persisted' ||
          (event.type === 'unit.persistenceFailed' && event.intent === 'create')) &&
        createdDestinationId !== undefined &&
        event.destinationIds.includes(createdDestinationId)
      );
    },
    hasDestinationsToDelete: ({ event }) =>
      event.type === 'destination.deleteMany' && event.destinationIds.length > 0,
    loadedUnitRemovedViewedDestination: ({ context, event }) =>
      (event.type === 'unit.loaded' || event.type === 'unit.persisted') &&
      Boolean(
        context.selectedDestinationId &&
        !getConfiguredDestinations(event.unitDefinition).some(
          ({ id }) => id === context.selectedDestinationId
        )
      ),
    // The first unit load is already being resolved. Every later load also refreshes cluster state.
    hasPreviouslyLoadedUnit: ({ context, event }) =>
      event.type === 'unit.loaded' && context.hasReceivedUnit,
    isExternalStorage: ({ event }) =>
      event.type === 'destination.create' && event.formData.storageKind === 'external_storage',
    isRemoteElasticsearch: ({ event }) =>
      event.type === 'destination.create' && event.formData.storageKind === 'remote_elasticsearch',
    isLocalElasticsearch: ({ event }) =>
      event.type === 'destination.create' && event.formData.storageKind === 'local_elasticsearch',
    isDeletePersistenceFailure: ({ event }) =>
      event.type === 'unit.persistenceFailed' && event.intent === 'delete',
    unitSaveIsIdle: stateIn('#destinationsUnitSaveIdle'),
  },
}).createMachine({
  id: 'streamsDestinations',
  type: 'parallel',
  context: ({ input }) => ({
    unitDefinition: input.unitDefinition,
    persistedUnitDefinition: input.unitDefinition,
    draftDestinationIds: [],
    hasReceivedUnit: false,
    parentRef: input.parentRef,
    stageOnMap: input.stageOnMap,
    resolvedIndicesByDestination: new Map(),
    destinationDetailRefs: new Map(),
    destinationDetailViewerIds: new Map(),
  }),
  invoke: { id: 'watchTimefilter', src: 'watchTimefilter' },
  on: {
    'destinationDetail.hide': { actions: 'hideDestinationDetail' },
    'unit.persistenceFailed': {
      guard: 'isDeletePersistenceFailure',
      actions: 'restoreUnitAfterPersistenceFailure',
    },
    'destination.delete': {
      guard: 'unitSaveIsIdle',
      actions: ['deleteDestination', 'notifyParentDelete', 'closeFlyout'],
    },
    'destination.deleteMany': {
      guard: and(['unitSaveIsIdle', 'hasDestinationsToDelete']),
      actions: ['deleteDestinations', 'notifyParentDeleteMany'],
    },
  },
  states: {
    configuring: {
      initial: 'idle',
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
            'destination.create': [
              {
                target: 'persisting',
                guard: and(['isExternalStorage', 'canCreateDestination', 'unitSaveIsIdle']),
                actions: ['storeCreationForm', 'stageCreatedS3Destination', 'notifyParentCreate'],
              },
              {
                target: 'persisting',
                guard: and(['isRemoteElasticsearch', 'canCreateDestination', 'unitSaveIsIdle']),
                actions: [
                  'storeCreationForm',
                  'stageCreatedRemoteElasticsearchDestination',
                  'notifyParentCreate',
                ],
              },
              {
                target: 'preparingApiKey',
                guard: and(['isLocalElasticsearch', 'canCreateDestination', 'unitSaveIsIdle']),
                actions: ['storeCreationForm', 'assignPendingDestination'],
              },
            ],
            'modal.closeCreate': { target: 'idle', actions: 'clearCreate' },
          },
        },
        preparingApiKey: {
          invoke: {
            id: 'prepareApiKey',
            src: 'prepareApiKey',
            input: ({ context }) => {
              const pendingDestination = context.creationContext?.pendingDestination;
              if (!pendingDestination) {
                throw new Error('Expected a pending destination');
              }
              return {
                destinationId: pendingDestination.id,
                patterns: pendingDestination.patterns,
                stageOnMap: context.stageOnMap,
              };
            },
            onDone: {
              target: 'persisting',
              actions: ['stageCreatedDestination', 'notifyParentCreate'],
            },
            onError: {
              target: 'supplyingConfiguration',
              actions: 'storeApiKeyError',
            },
          },
        },
        persisting: {
          on: {
            'unit.staged': { target: 'idle', actions: 'clearCreate' },
            'unit.persisted': {
              guard: 'isCreatedDestination',
              target: 'idle',
              actions: ['notifyDestinationCreated', 'clearCreate'],
            },
            'unit.persistenceFailed': {
              guard: 'isCreatedDestination',
              target: 'failed',
              actions: ['revokePendingDestinationApiKey', 'storePersistenceError'],
            },
          },
        },
        failed: {
          on: {
            'modal.closeCreate': { target: 'idle', actions: 'clearCreate' },
          },
        },
      },
    },
    unitSave: {
      initial: 'idle',
      states: {
        idle: {
          id: 'destinationsUnitSaveIdle',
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
    // This region handles every unit event, which overrides any root handler for them,
    // so syncing the unit and the delete toast have to happen here.
    // Indices are the ones written to in the page time range, so each range change, refresh or
    // unit change reloads them. Every reload keeps the previous indices until the new ones arrive,
    // so their views keep their place; the views mark what depends on the range as loading.
    resolvedIndices: {
      initial: 'loading',
      on: {
        'resolvedIndices.reload': { target: '.loading' },
        'timefilter.changed': {
          target: '.loading',
          actions: ['resetDestinationDetails', 'updateTimeRange'],
        },
        'unit.persisted': {
          target: '.loading',
          actions: ['syncLoadedUnit', 'notifyDestinationDeleted'],
        },
        'unit.loaded': [
          {
            guard: 'hasPreviouslyLoadedUnit',
            target: '.loading',
            actions: 'syncLoadedUnit',
          },
          { actions: 'syncLoadedUnit' },
        ],
      },
      states: {
        loading: {
          entry: 'resetDestinationDetails',
          initial: 'awaitingTimeRange',
          states: {
            awaitingTimeRange: {
              always: { guard: 'hasTimeRange', target: 'fetching' },
            },
            fetching: {
              invoke: {
                id: 'loadResolvedIndices',
                src: 'loadResolvedIndices',
                input: ({ context }): LoadResolvedIndicesInput => {
                  if (!context.timeRange) {
                    throw new Error('Expected a time range');
                  }
                  return { timeRange: context.timeRange };
                },
                onDone: {
                  target: '#destinationsResolvedIndicesReady',
                  actions: 'storeResolvedIndices',
                },
                onError: {
                  target: '#destinationsResolvedIndicesUnavailable',
                  actions: ['storeResolvedIndicesError', 'notifyResolvedIndicesError'],
                },
              },
            },
          },
          on: {
            'destinationDetail.show': [
              {
                guard: 'hasDestinationDetail',
                actions: ['addDestinationDetailViewer', 'requestIndexStats'],
              },
              {
                actions: [
                  'spawnPendingDestinationDetail',
                  'addDestinationDetailViewer',
                  'requestIndexStats',
                ],
              },
            ],
          },
        },
        ready: {
          id: 'destinationsResolvedIndicesReady',
          entry: 'updateDestinationDetails',
          on: {
            'destinationDetail.show': [
              {
                guard: 'hasDestinationDetail',
                actions: ['addDestinationDetailViewer', 'requestIndexStats'],
              },
              {
                actions: [
                  'spawnDestinationDetail',
                  'addDestinationDetailViewer',
                  'requestIndexStats',
                ],
              },
            ],
          },
        },
        unavailable: {
          id: 'destinationsResolvedIndicesUnavailable',
          entry: 'updateDestinationDetails',
          on: {
            'destinationDetail.show': [
              {
                guard: 'hasDestinationDetail',
                actions: ['addDestinationDetailViewer', 'requestIndexStats'],
              },
              {
                actions: [
                  'spawnDestinationDetail',
                  'addDestinationDetailViewer',
                  'requestIndexStats',
                ],
              },
            ],
          },
        },
      },
    },
    flyout: {
      initial: 'closed',
      on: {
        'destination.view': {
          target: '.open',
          reenter: true,
          actions: 'selectViewedDestination',
        },
        'flyout.close': { target: '.closed', actions: 'closeFlyout' },
        'modal.openCreate': { target: '.closed', actions: 'closeFlyout' },
        'unit.loaded': {
          guard: 'loadedUnitRemovedViewedDestination',
          target: '.closed',
          actions: 'closeFlyout',
        },
        'unit.persisted': {
          guard: 'loadedUnitRemovedViewedDestination',
          target: '.closed',
          actions: 'closeFlyout',
        },
      },
      states: {
        closed: {},
        open: {},
      },
    },
  },
});

export type DestinationsActorRef = ActorRefFrom<typeof destinationsStateMachine>;

// Keyed by unit so unrelated context updates keep the same array, which the grid relies on.
const destinationViewModelsByUnit = new WeakMap<
  DestinationsStateContext['unitDefinition'],
  DestinationViewModel[]
>();

export const getDestinationViewModels = ({
  unitDefinition,
}: DestinationsStateContext): DestinationViewModel[] => {
  const cachedDestinationViewModels = destinationViewModelsByUnit.get(unitDefinition);
  if (cachedDestinationViewModels) {
    return cachedDestinationViewModels;
  }

  const destinationViewModels = getConfiguredDestinations(unitDefinition);
  destinationViewModelsByUnit.set(unitDefinition, destinationViewModels);
  return destinationViewModels;
};

type Toasts = CoreStart['notifications']['toasts'];

function createNotifyDestinationCreatedAction({ toasts }: { toasts: Toasts }) {
  return () => {
    toasts.addSuccess({
      title: i18n.translate('xpack.streams.destinations.destinationCreatedToastTitle', {
        defaultMessage: 'New destination created',
      }),
    });
  };
}

function createNotifyDestinationDeletedAction({ toasts }: { toasts: Toasts }) {
  return ({ event }: { event: DestinationsStateEvent }) => {
    if (event.type !== 'unit.persisted' || event.destinationIds.length === 0) {
      return;
    }
    const remainingDestinationIds = new Set(
      getConfiguredDestinations(event.unitDefinition).map(({ id }) => id)
    );
    if (event.destinationIds.some((destinationId) => remainingDestinationIds.has(destinationId))) {
      return;
    }
    notifyUnitUpdated(toasts);
  };
}

const revokeDestinationApiKey = async ({
  services,
  toasts,
  destinationId,
  apiKeyId,
}: {
  services: DestinationApiKeyServices;
  toasts: Toasts;
  destinationId: string;
  apiKeyId: string;
}): Promise<void> => {
  try {
    await services.delete(destinationId, apiKeyId);
  } catch {
    toasts.addWarning({
      title: i18n.translate('xpack.streams.destinations.unusedApiKeyRevokeFailedTitle', {
        defaultMessage: 'Could not revoke the unused API key',
      }),
      text: i18n.translate('xpack.streams.destinations.unusedApiKeyRevokeFailedText', {
        defaultMessage:
          'The API key created for {destinationId} is still active. Invalidate it from Stack Management > API keys.',
        values: { destinationId },
      }),
    });
  }
};

function createPrepareApiKeyActor({ services }: { services: DestinationApiKeyServices }) {
  return fromPromise(
    async ({
      input: { destinationId, patterns, stageOnMap },
    }: {
      input: { destinationId: string; patterns: string[]; stageOnMap?: boolean };
    }): Promise<DestinationApiKey | undefined> => {
      if (stageOnMap) {
        await services.checkPrivileges(patterns);
        return;
      }
      return services.generate(destinationId, patterns);
    }
  );
}

function createRevokePendingDestinationApiKeyAction({
  services,
  toasts,
}: {
  services: DestinationApiKeyServices;
  toasts: Toasts;
}) {
  return ({ context }: { context: DestinationsStateContext }) => {
    const destinationId = context.creationContext?.pendingDestination?.id;
    const apiKeyId = context.creationContext?.pendingApiKeyId;
    if (destinationId && apiKeyId) {
      void revokeDestinationApiKey({ services, toasts, destinationId, apiKeyId });
    }
  };
}

function createLoadResolvedIndicesActor({
  streamsRepositoryClient,
  unitId,
}: DestinationApiKeyGenerationDeps) {
  return fromPromise(
    async ({
      input: { timeRange },
      signal,
    }: {
      input: LoadResolvedIndicesInput;
      signal: AbortSignal;
    }): Promise<ResolveUnitIndicesResponse> =>
      streamsRepositoryClient.fetch('GET /internal/streams/unit/{id}/_resolve_indices', {
        params: {
          path: { id: unitId },
          query: {
            start: new Date(timeRange.start).toISOString(),
            end: new Date(timeRange.end).toISOString(),
          },
        },
        signal,
      })
  );
}

function createWatchTimefilterActor({ timeState, timeState$ }: DestinationsTimeDeps) {
  const toTimeRangeEvent = ({ start, end }: TimeState): DestinationsStateEvent => ({
    type: 'timefilter.changed',
    timeRange: { start, end },
  });
  // Every later emission is a range change or a refresh, including one that keeps an absolute range.
  return fromEventObservable(() =>
    timeState$.pipe(
      filter(({ kind }) => kind !== 'initial'),
      map((update) => toTimeRangeEvent(update.timeState)),
      startWith(toTimeRangeEvent(timeState))
    )
  );
}

function createNotifyResolvedIndicesErrorAction({ toasts }: { toasts: Toasts }) {
  return ({ event }: { event: DestinationsStateEvent }) => {
    if (event.type !== 'xstate.error.actor.loadResolvedIndices') {
      return;
    }
    toasts.addError(getFormattedError(event.error), {
      title: i18n.translate('xpack.streams.destinations.resolvedIndicesLoadFailedTitle', {
        defaultMessage: 'Could not load destination indices',
      }),
    });
  };
}

export const createDestinationsMachineImplementations = ({
  toasts,
  apiKeyGenerationDeps,
  timeState,
  timeState$,
}: {
  toasts: Toasts;
  apiKeyGenerationDeps: DestinationApiKeyGenerationDeps;
} & DestinationsTimeDeps): MachineImplementationsFrom<typeof destinationsStateMachine> => {
  const services = createDestinationApiKeyServices(apiKeyGenerationDeps);
  return {
    actors: {
      prepareApiKey: createPrepareApiKeyActor({ services }),
      loadResolvedIndices: createLoadResolvedIndicesActor(apiKeyGenerationDeps),
      watchTimefilter: createWatchTimefilterActor({ timeState, timeState$ }),
      destinationDetail: destinationDetailStateMachine.provide(
        createDestinationDetailMachineImplementations(apiKeyGenerationDeps)
      ),
    },
    actions: {
      notifyDestinationCreated: createNotifyDestinationCreatedAction({ toasts }),
      notifyDestinationDeleted: createNotifyDestinationDeletedAction({ toasts }),
      notifyResolvedIndicesError: createNotifyResolvedIndicesErrorAction({ toasts }),
      revokePendingDestinationApiKey: createRevokePendingDestinationApiKeyAction({
        services,
        toasts,
      }),
    },
  };
};
