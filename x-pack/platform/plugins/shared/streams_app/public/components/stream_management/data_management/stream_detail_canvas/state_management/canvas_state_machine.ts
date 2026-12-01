/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import { withNotifyOnErrors } from '@kbn/kibana-utils-plugin/public';
import { i18n } from '@kbn/i18n';
import { getPlaceholderFor } from '@kbn/xstate-utils';
import {
  type ActionArgs,
  and,
  assign,
  fromCallback,
  fromPromise,
  type MachineImplementationsFrom,
  not,
  raise,
  sendTo,
  setup,
  stateIn,
  stopChild,
} from 'xstate';
import { processingFlyoutMachine } from '../../../../stream_processing_flyout/state_management/processing_flyout_machine';
import { routingFlyoutMachine } from '../../../../stream_routing_flyout/state_management/routing_flyout_machine';
import {
  createDestinationsMachineImplementations,
  destinationsStateMachine,
} from '../../../../streams_layout/destinations/state_machines/destinations_state_machine';
import { createDestinationApiKeyServices } from '../../../../streams_layout/destinations/destination_api_keys';
import {
  getUnitDestinations,
  localElasticsearchCredentialName,
} from '../../../../streams_layout/destinations/destination_models';
import {
  createSourcesMachineImplementations,
  sourcesStateMachine,
} from '../../../../streams_layout/sources/state_machines/sources_state_machine';
import { getUnitSources } from '../../../../streams_layout/sources/source_models';
import {
  createDefaultUnit,
  type Unit,
  type UnitRepository,
} from '../../../../../services/unit_repository';
import {
  UNCONNECTED_PIPELINE_REASON,
  getUnconnectedPipelines,
  getUnfedDestinations,
  getUnreachableScopes,
} from '../../../../../services/unit_connections';
import { usedComponentIds } from '../../../../../services/unit_pipeline';
import {
  getProcessingDiagnostics,
  getRoutingDiagnostics,
} from '../../../../../services/unit_diagnostics';
import { releaseDraftApiKeys } from '../../../../../services/draft_api_keys';
import { getFormattedError } from '../../../../../util/errors';
import {
  CANVAS_URL_STATE_KEY,
  canvasUrlSchema,
  type CanvasUrlSchema,
} from '../../../../../../common/url_schema';
import {
  defaultCanvasUrlState,
  type CanvasCreateHistoryRef,
  type CanvasStateServiceDeps,
  type CanvasUrlInput,
  type CanvasUrlEvent,
  type CanvasState,
  type UnitValidationInput,
} from './types';
import {
  PROCESSING_FLYOUT_ID,
  canApplyProcessingDraft,
  getProcessingFlyoutOpening,
  getProcessingStageUpdate,
  notifyProcessingSaved,
  rejectBusyProcessingSave,
  rejectMissingSlotProcessingSave,
} from './processing_flyout_actions';
import {
  ROUTING_FLYOUT_ID,
  canApplyRoutingDraft,
  getRoutingFlyoutInput,
  getRoutingStageUpdate,
  notifyRoutingStaged,
  rejectBusyRoutingSave,
  rejectMissingRoutingSave,
} from './routing_flyout_actions';

export interface StoreUrlStateParams {
  urlState: CanvasUrlInput;
}

const CLOSE_PROCESSING_FLYOUT = ['stopProcessingFlyout', 'clearProcessingFlyout'] as const;
const CLOSE_ROUTING_FLYOUT = ['stopRoutingFlyout', 'clearRoutingFlyout'] as const;

const SAVE_FAILURE_TRANSITION = {
  target: 'saveFailed',
  actions: ['storeUnitFailure', 'storeSaveDiagnostics', 'notifyUnitFailure'],
} as const;

class CanvasSaveError extends Error {
  constructor(
    public readonly retryDestinationKeys: Record<string, string>,
    options: ErrorOptions
  ) {
    super(getFormattedError(options.cause).message, options);
  }
}

const COMPONENT_CHANGE_TRANSITIONS = [
  {
    guard: 'isSourceCreate',
    actions: ['recordHistory', 'storeNextUnit', 'notifySourceStaged', 'syncNextUnitToDestinations'],
  },
  {
    guard: 'isDestinationCreate',
    actions: [
      'recordHistory',
      'storeNextUnit',
      'storeDraftDestinationCredentials',
      'notifyDestinationStaged',
      'syncNextUnitToSources',
    ],
  },
  { actions: ['syncNextUnitToSources', 'syncNextUnitToDestinations'] },
] as const;

export const canvasStateMachine = setup({
  types: {
    input: {} as CanvasUrlInput,
    context: {} as CanvasState,
    events: {} as CanvasUrlEvent,
  },
  actors: {
    initializeUrl: getPlaceholderFor(createUrlInitializerActor),
    sourcesMachine: getPlaceholderFor(createSourcesMachineActor),
    destinationsMachine: getPlaceholderFor(createDestinationsMachineActor),
    loadUnitDefinition: getPlaceholderFor(createLoadUnitDefinitionActor),
    validateUnitDefinition: getPlaceholderFor(createValidateUnitDefinitionActor),
    persistUnitDefinition: getPlaceholderFor(createPersistUnitDefinitionActor),
    processingFlyoutMachine,
    routingFlyoutMachine,
  },
  actions: {
    /* URL state actions */
    storeUrlState: assign((_, params: StoreUrlStateParams) => ({
      urlState: params.urlState,
    })),
    syncUrlState: getPlaceholderFor(createUrlSyncAction),
    storeNodePositions: assign(({ context, event }) =>
      event.type === 'nodes.positions.change'
        ? {
            nodePositions: {
              ...context.nodePositions,
              ...event.positions,
            },
          }
        : {}
    ),
    restoreNodePositions: assign(({ event }) =>
      event.type === 'nodes.positions.restore' ? { nodePositions: event.positions } : {}
    ),
    storeDraftDestinationCredentials: assign(({ context, event }) => {
      if (event.type !== 'unit.changed' || !('destinationIds' in event)) {
        return {};
      }
      const [id] = event.destinationIds;
      if (!id) {
        return {};
      }
      return {
        draftDestinations: {
          ...context.draftDestinations,
          [id]: {
            secrets: event.secrets,
            apiKeyPatterns: event.draftApiKeyPatterns,
          },
        },
      };
    }),
    trackDraftSourceKeyRequest: assign(({ context, event }) =>
      event.type === 'source.draftKeyRequested'
        ? {
            draftSourceKeyRequests: {
              ...context.draftSourceKeyRequests,
              [event.sourceId]: (context.draftSourceKeyRequests[event.sourceId] ?? 0) + 1,
            },
          }
        : {}
    ),
    storeDraftSourceKey: assign(({ context, event }) => {
      if (event.type !== 'source.draftKeyReceived') {
        return {};
      }
      const count = context.draftSourceKeyRequests[event.sourceId];
      if (!count) {
        return {};
      }
      return {
        draftSourceKeyRequests: { ...context.draftSourceKeyRequests, [event.sourceId]: count - 1 },
        ...(event.apiKeyId
          ? {
              draftSourceKeys: {
                ...context.draftSourceKeys,
                [event.sourceId]: [
                  ...(context.draftSourceKeys[event.sourceId] ?? []),
                  event.apiKeyId,
                ],
              },
            }
          : {}),
      };
    }),
    forgetDraftSourceKey: assign(({ context, event }) =>
      event.type === 'source.draftKeyDeleted'
        ? {
            draftSourceKeys: {
              ...context.draftSourceKeys,
              [event.sourceId]: (context.draftSourceKeys[event.sourceId] ?? []).filter(
                (id) => id !== event.apiKeyId
              ),
            },
          }
        : {}
    ),
    updateRenewedDraftKeys: assign(({ context, event }) => {
      if (event.type !== 'draftKeys.renewed') {
        return {};
      }
      const expiredIds = new Set(event.expiredSourceKeyIds);
      return {
        draftSourceKeys: Object.fromEntries(
          Object.entries(context.draftSourceKeys).map(([sourceId, ids]) => [
            sourceId,
            ids.filter((id) => !expiredIds.has(id)),
          ])
        ),
      };
    }),
    syncExpiredDraftSourceKeys: sendTo(
      ({ context }) => context.sourcesRef,
      ({ event }) => ({
        type: 'apiKey.draftExpired' as const,
        apiKeyIds: event.type === 'draftKeys.renewed' ? event.expiredSourceKeyIds : [],
      })
    ),
    notifyExpiredDraftSourceKeys: getPlaceholderFor(createNotifyExpiredDraftSourceKeysAction),
    storeNextUnit: assign(({ context, event }) =>
      event.type === 'unit.stage' || event.type === 'unit.changed'
        ? {
            nextUnit: isEqual(event.unitDefinition, context.unit)
              ? context.unit
              : event.unitDefinition,
            error: undefined,
          }
        : {}
    ),
    releaseUnusedDraftSourceKeys: getPlaceholderFor(createReleaseUnusedDraftSourceKeysAction),
    storeLoadedUnitDefinition: assign(({ context, event }) =>
      event.type === 'xstate.done.actor.loadUnitDefinition'
        ? {
            unit: event.output,
            nextUnit: event.output,
            draftDestinations: {},
            draftSourceKeys: {},
            draftSourceKeyRequests: {},
            flyoutStagedUnit: undefined,
            routingDiagnostics: [],
            processingDiagnostics: [],
            retryDestinationKeys: undefined,
            error: undefined,
          }
        : context
    ),
    storePersistedUnitDefinition: assign(({ event }) => {
      if (event.type !== 'xstate.done.actor.persistUnitDefinition') {
        return {};
      }
      return {
        unit: event.output,
        nextUnit: event.output,
        draftDestinations: {},
        draftSourceKeys: {},
        draftSourceKeyRequests: {},
        flyoutStagedUnit: undefined,
        routingDiagnostics: [],
        processingDiagnostics: [],
        retryDestinationKeys: undefined,
        error: undefined,
      };
    }),
    storeSaveDiagnostics: assign(({ context, event }) => {
      if (
        event.type !== 'xstate.error.actor.validateUnitDefinition' &&
        event.type !== 'xstate.error.actor.persistUnitDefinition'
      ) {
        return {};
      }
      const error = event.error instanceof CanvasSaveError ? event.error.cause : event.error;
      return {
        routingDiagnostics: getRoutingDiagnostics(error, context.nextUnit),
        processingDiagnostics: getProcessingDiagnostics(error, context.nextUnit),
        retryDestinationKeys:
          event.error instanceof CanvasSaveError
            ? event.error.retryDestinationKeys
            : context.retryDestinationKeys,
      };
    }),
    storeUnitFailure: assign({
      error: ({ event }) =>
        event.type === 'xstate.error.actor.loadUnitDefinition' ||
        event.type === 'xstate.error.actor.validateUnitDefinition' ||
        event.type === 'xstate.error.actor.persistUnitDefinition'
          ? getFormattedError(event.error)
          : undefined,
      routingDiagnostics: [],
      processingDiagnostics: [],
    }),
    notifyUnitFailure: getPlaceholderFor(createNotifyUnitFailureAction),
    notifyUnitSaved: getPlaceholderFor(createNotifyUnitSavedAction),
    recordHistory: getPlaceholderFor(createRecordHistoryAction),
    resetHistory: getPlaceholderFor(createResetHistoryAction),
    notifySourcesUnitSaveStarted: sendTo(
      ({ context }) => context.sourcesRef,
      () => ({ type: 'unit.save.started' as const })
    ),
    notifyDestinationsUnitSaveStarted: sendTo(
      ({ context }) => context.destinationsRef,
      () => ({ type: 'unit.save.started' as const })
    ),
    notifySourcesUnitSaveFinished: sendTo(
      ({ context }) => context.sourcesRef,
      () => ({ type: 'unit.save.finished' as const })
    ),
    notifyDestinationsUnitSaveFinished: sendTo(
      ({ context }) => context.destinationsRef,
      () => ({ type: 'unit.save.finished' as const })
    ),
    notifySourceStaged: sendTo(
      ({ context }) => context.sourcesRef,
      () => ({ type: 'unit.staged' as const })
    ),
    notifyDestinationStaged: sendTo(
      ({ context }) => context.destinationsRef,
      () => ({ type: 'unit.staged' as const })
    ),
    stopProcessingFlyout: stopChild(PROCESSING_FLYOUT_ID),
    clearProcessingFlyout: assign({ processingFlyout: undefined }),
    openProcessingFlyout: assign(({ context, event, spawn, self }) => {
      if (event.type !== 'processing.open') {
        return {};
      }
      const opening = getProcessingFlyoutOpening(
        context.nextUnit,
        event,
        self,
        usedComponentIds(context.unit)
      );
      if (!opening) {
        return {};
      }
      const { input, line } = opening;
      const processorIds = new Set(input.processors.map(({ id }) => id));
      const ref = spawn('processingFlyoutMachine', {
        id: PROCESSING_FLYOUT_ID,
        input: {
          ...input,
          diagnostics: context.processingDiagnostics?.filter(({ processorId }) =>
            processorIds.has(processorId)
          ),
        },
      });
      return { processingFlyout: { slot: input.slot, ref, ...(line ? { line } : {}) } };
    }),
    stageProcessingDraft: assign((args) => getProcessingStageUpdate(args)),
    markFlyoutStagedUnit: assign({ flyoutStagedUnit: ({ context }) => context.nextUnit }),
    notifyProcessingSaved,
    rejectMissingSlotProcessingSave,
    rejectBusyProcessingSave,
    stopRoutingFlyout: stopChild(ROUTING_FLYOUT_ID),
    clearRoutingFlyout: assign({ routingFlyout: undefined }),
    openRoutingFlyout: assign(({ context, event, spawn, self }) => {
      if (event.type !== 'routing.open') {
        return {};
      }
      const { target, readOnly = false } = event;
      const input = getRoutingFlyoutInput(
        context.nextUnit,
        target,
        self,
        readOnly,
        context.routingDiagnostics
      );
      if (!input) {
        return { routingFlyout: { target } };
      }
      const ref = spawn('routingFlyoutMachine', { id: ROUTING_FLYOUT_ID, input });
      return { routingFlyout: { target, ref } };
    }),
    stageRoutingDraft: assign((args) => getRoutingStageUpdate(args)),
    syncNextUnitToSources: sendTo(
      ({ context }) => context.sourcesRef,
      ({ context }) => ({
        type: 'unit.loaded' as const,
        unitDefinition: context.nextUnit,
        persistedUnitDefinition: context.unit,
      })
    ),
    syncNextUnitToDestinations: sendTo(
      ({ context }) => context.destinationsRef,
      ({ context }) => ({
        type: 'unit.loaded' as const,
        unitDefinition: context.nextUnit,
        persistedUnitDefinition: context.unit,
      })
    ),
    notifyRoutingStaged,
    rejectMissingRoutingSave,
    rejectBusyRoutingSave,
  },
  guards: {
    canSaveUnit: ({ context }) =>
      context.unit !== context.nextUnit &&
      !context.nextUnit.unit.sources.some(({ id }) => context.draftSourceKeyRequests[id] > 0) &&
      !context.sourcesRef.getSnapshot().matches({ flyout: { apiKey: 'deleting' } }) &&
      !context.destinationsRef.getSnapshot().matches({ configuring: 'preparingApiKey' }),
    canEditUnit: and([
      not(stateIn({ ready: { unit: 'validating' } })),
      not(stateIn({ ready: { unit: 'persisting' } })),
    ]),
    isSourceCreate: ({ event }) =>
      event.type === 'unit.changed' && event.intent === 'create' && 'sourceIds' in event,
    isDestinationCreate: ({ event }) =>
      event.type === 'unit.changed' && event.intent === 'create' && 'destinationIds' in event,
    canApplyProcessingDraft,
    canApplyRoutingDraft,
  },
}).createMachine({
  id: 'canvasMachine',
  initial: 'initializingFromUrl',
  states: {
    initializingFromUrl: {
      invoke: {
        src: 'initializeUrl',
      },
      on: {
        'url.init': {
          actions: [
            { type: 'storeUrlState', params: ({ event }) => event },
            { type: 'syncUrlState' },
          ],
          target: 'ready',
        },
      },
    },
    ready: {
      id: 'ready',
      type: 'parallel',
      on: {
        'url.sync': {
          actions: [{ type: 'syncUrlState' }],
        },
        'nodes.positions.change': {
          actions: 'storeNodePositions',
        },
        'nodes.positions.restore': {
          actions: 'restoreNodePositions',
        },
        'unit.stage': {
          guard: 'canEditUnit',
          actions: ['storeNextUnit', 'syncNextUnitToSources', 'syncNextUnitToDestinations'],
        },
        'source.draftKeyRequested': { actions: 'trackDraftSourceKeyRequest' },
        'source.draftKeyReceived': { actions: 'storeDraftSourceKey' },
        'source.draftKeyDeleted': { actions: 'forgetDraftSourceKey' },
        'draftKeys.renewed': {
          actions: [
            'notifyExpiredDraftSourceKeys',
            'updateRenewedDraftKeys',
            'syncExpiredDraftSourceKeys',
          ],
        },
        'flyout.open': {
          actions: [
            {
              type: 'storeUrlState',
              params: ({ event, context }) => ({
                urlState: {
                  ...context.urlState,
                  flyoutName: event.flyoutName,
                  flyoutKind: event.flyoutKind ?? null,
                  flyoutTab: 'overview',
                },
              }),
            },
            raise({ type: 'url.sync' }),
          ],
        },
        'flyout.tab': {
          actions: [
            {
              type: 'storeUrlState',
              params: ({ event, context }) => ({
                urlState: {
                  ...context.urlState,
                  flyoutTab: event.flyoutTab,
                },
              }),
            },
            raise({ type: 'url.sync' }),
          ],
        },
        'flyout.close': {
          actions: [
            {
              type: 'storeUrlState',
              params: ({ context }) => ({
                urlState: {
                  ...context.urlState,
                  flyoutName: null,
                  flyoutKind: null,
                  flyoutTab: null,
                },
              }),
            },
            raise({ type: 'url.sync' }),
          ],
        },
        'search.change': {
          actions: [
            {
              type: 'storeUrlState',
              params: ({ event, context }) => ({
                urlState: {
                  ...context.urlState,
                  query: event.query || null,
                },
              }),
            },
            // Typing should not leave one history entry per keystroke.
            raise({ type: 'url.sync', replace: true }),
          ],
        },
        'routing.open': {
          actions: [...CLOSE_ROUTING_FLYOUT, 'openRoutingFlyout'],
        },
        'routing.close': {
          actions: CLOSE_ROUTING_FLYOUT,
        },
        // Staged like any other canvas edit: the rules are persisted when the canvas is saved.
        'routing.save': [
          {
            guard: and(['canEditUnit', 'canApplyRoutingDraft']),
            actions: [
              'stageRoutingDraft',
              'markFlyoutStagedUnit',
              'syncNextUnitToSources',
              'syncNextUnitToDestinations',
              'notifyRoutingStaged',
              ...CLOSE_ROUTING_FLYOUT,
            ],
          },
          { guard: 'canEditUnit', actions: 'rejectMissingRoutingSave' },
          { actions: 'rejectBusyRoutingSave' },
        ],
        'processing.open': {
          actions: [...CLOSE_PROCESSING_FLYOUT, 'openProcessingFlyout'],
        },
        'processing.close': {
          actions: CLOSE_PROCESSING_FLYOUT,
        },
        'processing.save': [
          {
            guard: and(['canEditUnit', 'canApplyProcessingDraft']),
            actions: [
              'recordHistory',
              'stageProcessingDraft',
              'markFlyoutStagedUnit',
              'syncNextUnitToSources',
              'syncNextUnitToDestinations',
              'notifyProcessingSaved',
              ...CLOSE_PROCESSING_FLYOUT,
            ],
          },
          { guard: 'canEditUnit', actions: 'rejectMissingSlotProcessingSave' },
          { actions: 'rejectBusyProcessingSave' },
        ],
      },
      states: {
        unit: {
          initial: 'loading',
          states: {
            loading: {
              entry: ['notifySourcesUnitSaveStarted', 'notifyDestinationsUnitSaveStarted'],
              invoke: {
                id: 'loadUnitDefinition',
                src: 'loadUnitDefinition',
                onDone: {
                  target: 'ready',
                  actions: [
                    'releaseUnusedDraftSourceKeys',
                    'storeLoadedUnitDefinition',
                    'syncNextUnitToSources',
                    'syncNextUnitToDestinations',
                    'resetHistory',
                  ],
                },
                onError: {
                  target: 'loadFailed',
                  actions: ['storeUnitFailure', 'notifyUnitFailure'],
                },
              },
            },
            loadFailed: {
              on: {
                'unit.reload': { target: 'loading' },
              },
            },
            ready: {
              entry: ['notifySourcesUnitSaveFinished', 'notifyDestinationsUnitSaveFinished'],
              on: {
                'unit.changed': COMPONENT_CHANGE_TRANSITIONS,
                'unit.save': {
                  guard: 'canSaveUnit',
                  target: 'validating',
                },
                'unit.reload': { target: 'reloading' },
              },
            },
            reloading: {
              entry: ['notifySourcesUnitSaveStarted', 'notifyDestinationsUnitSaveStarted'],
              invoke: {
                id: 'loadUnitDefinition',
                src: 'loadUnitDefinition',
                onDone: {
                  target: 'ready',
                  actions: [
                    'releaseUnusedDraftSourceKeys',
                    'storeLoadedUnitDefinition',
                    'syncNextUnitToSources',
                    'syncNextUnitToDestinations',
                    'resetHistory',
                  ],
                },
                onError: {
                  target: 'reloadFailed',
                  actions: ['storeUnitFailure', 'notifyUnitFailure'],
                },
              },
            },
            reloadFailed: {
              entry: ['notifySourcesUnitSaveFinished', 'notifyDestinationsUnitSaveFinished'],
              on: {
                'unit.reload': { target: 'reloading' },
                'unit.changed': COMPONENT_CHANGE_TRANSITIONS,
              },
            },
            validating: {
              entry: ['notifySourcesUnitSaveStarted', 'notifyDestinationsUnitSaveStarted'],
              invoke: {
                id: 'validateUnitDefinition',
                src: 'validateUnitDefinition',
                input: ({ context }): UnitValidationInput => ({ unit: context.nextUnit }),
                onDone: {
                  target: 'persisting',
                },
                onError: SAVE_FAILURE_TRANSITION,
              },
            },
            persisting: {
              invoke: {
                id: 'persistUnitDefinition',
                src: 'persistUnitDefinition',
                input: ({ context }) => {
                  const unit = context.nextUnit;
                  const destinations = unit.unit.destinations;
                  return {
                    unit,
                    secrets: Object.fromEntries(
                      destinations.flatMap(({ id }) =>
                        Object.entries(context.draftDestinations[id]?.secrets ?? {})
                      )
                    ),
                    draftSourceKeyIds: unit.unit.sources.flatMap(
                      ({ id }) => context.draftSourceKeys[id] ?? []
                    ),
                    retryDestinationKeys: context.retryDestinationKeys,
                    destinationKeysToCreate: destinations.flatMap(({ id }) => {
                      const patterns = context.draftDestinations[id]?.apiKeyPatterns;
                      return patterns ? [{ id, patterns }] : [];
                    }),
                  };
                },
                onDone: {
                  target: 'ready',
                  actions: [
                    'releaseUnusedDraftSourceKeys',
                    'storePersistedUnitDefinition',
                    'syncNextUnitToSources',
                    'syncNextUnitToDestinations',
                    'notifyUnitSaved',
                    'resetHistory',
                  ],
                },
                onError: SAVE_FAILURE_TRANSITION,
              },
            },
            saveFailed: {
              entry: ['notifySourcesUnitSaveFinished', 'notifyDestinationsUnitSaveFinished'],
              on: {
                'unit.changed': COMPONENT_CHANGE_TRANSITIONS,
                'unit.save': {
                  guard: 'canSaveUnit',
                  target: 'validating',
                },
                'unit.reload': { target: 'reloading' },
              },
            },
          },
        },
      },
    },
  },
  context: ({ spawn, self }) => {
    const unitDefinition = createDefaultUnit();
    return {
      urlState: defaultCanvasUrlState,
      unit: unitDefinition,
      nextUnit: unitDefinition,
      draftDestinations: {},
      draftSourceKeys: {},
      draftSourceKeyRequests: {},
      // Kept in the Canvas parent so API-backed coordinates can be loaded and
      // persisted alongside the unit without changing the graph components.
      nodePositions: {},
      error: undefined,
      sourcesRef: spawn('sourcesMachine', {
        input: {
          unitDefinition,
          metadataBySourceId: {},
          parentRef: self,
          stageOnMap: true,
        },
      }),
      destinationsRef: spawn('destinationsMachine', {
        input: {
          unitDefinition,
          parentRef: self,
          stageOnMap: true,
        },
      }),
    };
  },
});

export function createCanvasMachineImplementations({
  core,
  urlStateStorageContainer,
  apiKeyGenerationDeps,
  timeState,
  timeState$,
  loadSourceEnvironment,
  loadUnitDefinition,
  validateUnitDefinition = validateCanvasUnitDefinition,
  persistUnitDefinition,
  createHistoryRef,
}: CanvasStateServiceDeps & {
  createHistoryRef: CanvasCreateHistoryRef;
}): MachineImplementationsFrom<typeof canvasStateMachine> {
  return {
    actors: {
      initializeUrl: createUrlInitializerActor({ core, urlStateStorageContainer }),
      sourcesMachine: createSourcesMachineActor({
        core,
        apiKeyGenerationDeps,
        loadSourceEnvironment,
      }),
      destinationsMachine: createDestinationsMachineActor({
        core,
        apiKeyGenerationDeps,
        timeState,
        timeState$,
      }),
      loadUnitDefinition: createLoadUnitDefinitionActor({ loadUnitDefinition }),
      validateUnitDefinition: createValidateUnitDefinitionActor({ validateUnitDefinition }),
      persistUnitDefinition: createPersistUnitDefinitionActor({
        persistUnitDefinition,
        apiKeyGenerationDeps,
      }),
    },
    actions: {
      syncUrlState: createUrlSyncAction({ urlStateStorageContainer }),
      releaseUnusedDraftSourceKeys: createReleaseUnusedDraftSourceKeysAction(apiKeyGenerationDeps),
      notifyUnitFailure: createNotifyUnitFailureAction({ core }),
      notifyExpiredDraftSourceKeys: createNotifyExpiredDraftSourceKeysAction({ core }),
      notifyUnitSaved: createNotifyUnitSavedAction({ core }),
      recordHistory: createRecordHistoryAction(createHistoryRef),
      resetHistory: createResetHistoryAction(createHistoryRef),
    },
  };
}

function createSourcesMachineActor({
  core,
  apiKeyGenerationDeps,
  loadSourceEnvironment,
}: Pick<CanvasStateServiceDeps, 'core' | 'apiKeyGenerationDeps' | 'loadSourceEnvironment'>) {
  return sourcesStateMachine.provide(
    createSourcesMachineImplementations({
      apiKeyGenerationDeps,
      toasts: core.notifications.toasts,
      loadSourceEnvironment,
    })
  );
}

function createDestinationsMachineActor({
  core,
  apiKeyGenerationDeps,
  timeState,
  timeState$,
}: Pick<CanvasStateServiceDeps, 'core' | 'apiKeyGenerationDeps' | 'timeState' | 'timeState$'>) {
  return destinationsStateMachine.provide(
    createDestinationsMachineImplementations({
      toasts: core.notifications.toasts,
      apiKeyGenerationDeps,
      timeState,
      timeState$,
    })
  );
}

function createLoadUnitDefinitionActor({
  loadUnitDefinition,
}: {
  loadUnitDefinition: UnitRepository['load'];
}) {
  return fromPromise(async () => loadUnitDefinition());
}

async function validateCanvasUnitDefinition({
  unit: unitDefinition,
}: UnitValidationInput): Promise<void> {
  const sourceIds = getUnitSources(unitDefinition).map(({ id }) => id);
  if (new Set(sourceIds).size !== sourceIds.length) {
    throw new Error(
      i18n.translate('xpack.streams.streamDetailCanvas.duplicateSourceIdsErrorMessage', {
        defaultMessage: 'Source IDs must be unique.',
      })
    );
  }
  const destinationIds = getUnitDestinations(unitDefinition).map(({ id }) => id);
  if (new Set(destinationIds).size !== destinationIds.length) {
    throw new Error(
      i18n.translate('xpack.streams.streamDetailCanvas.duplicateDestinationIdsErrorMessage', {
        defaultMessage: 'Destination IDs must be unique.',
      })
    );
  }
  const unconnected = getUnconnectedPipelines(unitDefinition);
  if (unconnected.some(({ reason }) => reason === UNCONNECTED_PIPELINE_REASON.noDestination)) {
    throw new Error(
      i18n.translate('xpack.streams.streamDetailCanvas.unconnectedProcessingErrorMessage', {
        defaultMessage:
          'Reconnect each processing node to a destination or remove its processors before saving.',
      })
    );
  }
  if (unconnected.some(({ reason }) => reason === UNCONNECTED_PIPELINE_REASON.noSource)) {
    throw new Error(
      i18n.translate('xpack.streams.streamDetailCanvas.unreachableProcessingErrorMessage', {
        defaultMessage:
          'Connect a source or a routing rule to each processing and routing node, or remove the disconnected nodes before saving.',
      })
    );
  }
  if (unconnected.some(({ reason }) => reason === UNCONNECTED_PIPELINE_REASON.noRuleTarget)) {
    throw new Error(
      i18n.translate('xpack.streams.streamDetailCanvas.unconnectedRuleErrorMessage', {
        defaultMessage:
          'Connect each routing rule to a destination or a pipeline before saving, or remove the rule.',
      })
    );
  }
  const [unreachable] = getUnreachableScopes(unitDefinition);
  if (unreachable) {
    throw new Error(
      i18n.translate('xpack.streams.streamDetailCanvas.unreachableScopeErrorMessage', {
        defaultMessage:
          'A routing rule of {pipelineId} only handles {signals}, but no source connected to it sends {signals}. Connect such a source before saving, or remove the rule.',
        values: { pipelineId: unreachable.pipeline.id, signals: unreachable.telemetry.join(', ') },
      })
    );
  }
  const [unfed] = getUnfedDestinations(unitDefinition);
  if (unfed) {
    throw new Error(
      i18n.translate('xpack.streams.streamDetailCanvas.unfedDestinationErrorMessage', {
        defaultMessage:
          '{pipelineId} forwards none of the signals {destinationId} accepts. Connect a source that sends them before saving, or unhook {destinationId}.',
        values: { pipelineId: unfed.pipeline.id, destinationId: unfed.destinationId },
      })
    );
  }
}

function createValidateUnitDefinitionActor({
  validateUnitDefinition,
}: {
  validateUnitDefinition: NonNullable<CanvasStateServiceDeps['validateUnitDefinition']>;
}) {
  return fromPromise(async ({ input }: { input: UnitValidationInput }) =>
    validateUnitDefinition(input)
  );
}

function createPersistUnitDefinitionActor({
  persistUnitDefinition,
  apiKeyGenerationDeps,
}: Pick<CanvasStateServiceDeps, 'persistUnitDefinition' | 'apiKeyGenerationDeps'>) {
  const { generate } = createDestinationApiKeyServices(apiKeyGenerationDeps);
  return fromPromise(
    async ({
      input: { unit, secrets, draftSourceKeyIds, destinationKeysToCreate, retryDestinationKeys },
    }: {
      input: {
        unit: Unit;
        secrets: NonNullable<Parameters<UnitRepository['persist']>[1]>;
        draftSourceKeyIds: string[];
        retryDestinationKeys?: Record<string, string>;
        destinationKeysToCreate: Array<{ id: string; patterns: string[] }>;
      };
    }) => {
      const destinationApiKeyIds = new Map<string, string>();
      const secretsToSave = { ...secrets };
      const previousIds = Object.values(retryDestinationKeys ?? {});
      const promoted = new Set(
        (await releaseDraftApiKeys(apiKeyGenerationDeps, previousIds)) ?? previousIds
      );
      try {
        for (const { id, patterns } of destinationKeysToCreate) {
          const previousKeyId = retryDestinationKeys?.[id];
          if (previousKeyId && promoted.has(previousKeyId)) {
            destinationApiKeyIds.set(id, previousKeyId);
            continue;
          }
          const key = await generate(id, patterns, true);
          destinationApiKeyIds.set(id, key.id);
          secretsToSave[localElasticsearchCredentialName(id)] = key.encoded;
        }

        const draftApiKeyIds = [...draftSourceKeyIds, ...destinationApiKeyIds.values()];
        const saveSecrets = Object.keys(secretsToSave).length > 0 ? secretsToSave : undefined;
        return await (draftApiKeyIds.length
          ? persistUnitDefinition(unit, saveSecrets, draftApiKeyIds)
          : persistUnitDefinition(unit, saveSecrets));
      } catch (error) {
        if (destinationApiKeyIds.size === 0) {
          throw error;
        }
        const ids = [...destinationApiKeyIds.values()];
        const retainedIds = new Set((await releaseDraftApiKeys(apiKeyGenerationDeps, ids)) ?? ids);
        throw new CanvasSaveError(
          Object.fromEntries([...destinationApiKeyIds].filter(([, id]) => retainedIds.has(id))),
          { cause: error }
        );
      }
    }
  );
}

function createReleaseUnusedDraftSourceKeysAction(
  apiKeyGenerationDeps: CanvasStateServiceDeps['apiKeyGenerationDeps']
) {
  return ({ context, event }: ActionArgs<CanvasState, CanvasUrlEvent, CanvasUrlEvent>) => {
    const publishedSourceIds = new Set(
      event.type === 'xstate.done.actor.persistUnitDefinition'
        ? event.output.unit.sources.map(({ id }) => id)
        : []
    );
    const unusedIds = Object.entries(context.draftSourceKeys).flatMap(([sourceId, keys]) =>
      publishedSourceIds.has(sourceId) ? [] : keys
    );
    void releaseDraftApiKeys(apiKeyGenerationDeps, unusedIds);
  };
}

function createRecordHistoryAction(createHistoryRef: CanvasCreateHistoryRef) {
  return () => createHistoryRef.current.record();
}

function createResetHistoryAction(createHistoryRef: CanvasCreateHistoryRef) {
  return () => createHistoryRef.current.reset();
}

function createNotifyExpiredDraftSourceKeysAction({ core }: Pick<CanvasStateServiceDeps, 'core'>) {
  return ({ context, event }: ActionArgs<CanvasState, CanvasUrlEvent, CanvasUrlEvent>) => {
    if (event.type !== 'draftKeys.renewed') {
      return;
    }
    const expiredIds = new Set(event.expiredSourceKeyIds);
    const hasExpiredKeyOnMap = context.nextUnit.unit.sources.some(({ id }) =>
      context.draftSourceKeys[id]?.some((keyId) => expiredIds.has(keyId))
    );
    if (hasExpiredKeyOnMap) {
      core.notifications.toasts.addWarning({
        title: i18n.translate('xpack.streams.canvas.expiredDraftSourceKeyTitle', {
          defaultMessage: 'Draft source API key expired',
        }),
        text: i18n.translate('xpack.streams.canvas.expiredDraftSourceKeyText', {
          defaultMessage:
            'Open the source details to generate a new API key before using the source.',
        }),
      });
    }
  };
}

function createNotifyUnitSavedAction({ core }: Pick<CanvasStateServiceDeps, 'core'>) {
  return () => {
    core.notifications.toasts.addSuccess({
      title: i18n.translate('xpack.streams.streamDetailCanvas.unitSavedSuccessTitle', {
        defaultMessage: 'Map saved',
      }),
    });
  };
}

function createNotifyUnitFailureAction({ core }: Pick<CanvasStateServiceDeps, 'core'>) {
  return ({ event }: ActionArgs<CanvasState, CanvasUrlEvent, CanvasUrlEvent>) => {
    if (
      event.type === 'xstate.error.actor.loadUnitDefinition' ||
      event.type === 'xstate.error.actor.validateUnitDefinition' ||
      event.type === 'xstate.error.actor.persistUnitDefinition'
    ) {
      core.notifications.toasts.addError(getFormattedError(event.error), {
        title: i18n.translate('xpack.streams.streamDetailCanvas.mapConfigurationErrorMessage', {
          defaultMessage: 'Unable to update the Map configuration',
        }),
      });
    }
  };
}

function createUrlSyncAction({
  urlStateStorageContainer,
}: Pick<CanvasStateServiceDeps, 'urlStateStorageContainer'>) {
  return ({ context, event }: ActionArgs<CanvasState, CanvasUrlEvent, CanvasUrlEvent>) => {
    urlStateStorageContainer.set(CANVAS_URL_STATE_KEY, context.urlState, {
      replace: event.type === 'url.sync' && event.replace === true,
    });
  };
}

function createUrlInitializerActor({
  core,
  urlStateStorageContainer,
}: Pick<CanvasStateServiceDeps, 'core' | 'urlStateStorageContainer'>) {
  return fromCallback(({ sendBack }) => {
    const urlStateValues = urlStateStorageContainer.get<CanvasUrlSchema>(CANVAS_URL_STATE_KEY);

    if (!urlStateValues) {
      return sendBack({
        type: 'url.init',
        urlState: defaultCanvasUrlState,
      });
    }

    const urlState = canvasUrlSchema.safeParse(urlStateValues);

    if (urlState.success) {
      const { flyoutName, flyoutKind, flyoutTab, query } = urlState.data;
      sendBack({
        type: 'url.init',
        urlState: {
          flyoutName,
          flyoutKind: flyoutKind ?? null,
          flyoutTab: flyoutName && !flyoutTab ? 'overview' : flyoutTab,
          query: query || null,
        },
      });
    } else {
      withNotifyOnErrors(core.notifications.toasts).onGetError(
        new Error('The default state will be used as fallback.')
      );
      sendBack({
        type: 'url.init',
        urlState: defaultCanvasUrlState,
      });
    }
  });
}
