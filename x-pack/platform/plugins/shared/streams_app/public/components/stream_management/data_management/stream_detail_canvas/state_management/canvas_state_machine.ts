/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import { withNotifyOnErrors } from '@kbn/kibana-utils-browser';
import { i18n } from '@kbn/i18n';
import { collectUnitComponentIds } from '@kbn/streams-schema';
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
  isKibanaErrorResponse,
  notifyApiKeysMayRemain,
  type Unit,
  type UnitRepository,
} from '../../../../../services/unit_repository';
import { applySourceCreate } from '../../../../../services/unit_component_save';
import {
  clearAwaitingActivity,
  getComponentsAwaitingActivity,
  endUnfedDestinationWaits,
  recordAwaitingActivity,
} from '../activity/awaiting_activity';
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
  type DestinationKeyRef,
  type HeldDestinationKey,
  type CanvasUrlInput,
  type CanvasUrlEvent,
  type CanvasState,
  type CanvasSaveResult,
  type UnitValidationInput,
} from './types';
import {
  PROCESSING_FLYOUT_ID,
  canApplyProcessingDraft,
  getProcessingFlyoutOpening,
  processingDraftChangesUnit,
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
const APPLY_PROCESSING_DRAFT = [
  'reserveComponentIds',
  'stageProcessingDraft',
  'markFlyoutStagedUnit',
  'syncNextUnitToSources',
  'syncNextUnitToDestinations',
  'notifyProcessingSaved',
  ...CLOSE_PROCESSING_FLYOUT,
] as const;

const SAVE_FAILURE_TRANSITION = {
  target: 'saveFailed',
  actions: ['storeUnitFailure', 'storeSaveDiagnostics', 'notifyUnitFailure'],
} as const;

/** Well inside the 10-minute grace after which any save revokes keys of unsaved destinations. */
const HELD_DESTINATION_KEY_REUSE_MS = 5 * 60 * 1000;

interface DestinationKeyState {
  held: Record<string, HeldDestinationKey>;
  superseded: DestinationKeyRef[];
}

class CanvasSaveError extends Error {
  constructor(
    public readonly destinationKeys: DestinationKeyState,
    /** The PUT got no answer from Kibana, so the server may have stored the unit. */
    public readonly mayHaveLanded: boolean,
    options: ErrorOptions
  ) {
    super(getFormattedError(options.cause).message, options);
  }
}

/** Ids that were on the Map since the last save or load. Undo and Redo can bring any of them back. */
const getReservedIds = ({ reservedIds = [], nextUnit }: CanvasState): string[] => [
  ...new Set([...reservedIds, ...collectUnitComponentIds(nextUnit.unit)]),
];

/** The unit a save returned, from the full save or the save of a source create. */
const getSavedUnit = (event: CanvasUrlEvent): Unit | undefined => {
  switch (event.type) {
    case 'xstate.done.actor.persistUnitDefinition':
      return event.output.unit;
    case 'xstate.done.actor.persistSourceCreate':
      return event.output;
    default:
      return undefined;
  }
};

const COMPONENT_CHANGE_TRANSITIONS = [
  { guard: and(['isSourceCreate', 'isSaveOutcomeUnknown']), actions: 'rejectSourceCreate' },
  { guard: 'isSourceCreate', target: 'savingSource', actions: 'prepareSourceSave' },
  {
    guard: 'isDestinationCreate',
    actions: [
      'recordHistory',
      'reserveComponentIds',
      'storeNextUnit',
      'storeDraftDestinationCredentials',
      'notifyDestinationStaged',
      'syncNextUnitToSources',
    ],
  },
  // Nothing on the Map sends a delete through a child machine. If one does, this resyncs the
  // child so the delete is undone.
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
    persistSourceCreate: getPlaceholderFor(createPersistSourceCreateActor),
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
    prepareSourceSave: assign(({ context, event }) =>
      event.type === 'unit.changed' && 'sourceIds' in event
        ? {
            sourceSave: {
              unit: applySourceCreate(context.unit, event.unitDefinition, event.sourceIds),
              sourceIds: event.sourceIds,
            },
          }
        : {}
    ),
    storeSavedSource: assign(({ context, event }) => {
      if (event.type !== 'xstate.done.actor.persistSourceCreate' || !context.sourceSave) {
        return {};
      }
      const unit = event.output;
      const nextUnit = applySourceCreate(context.nextUnit, unit, context.sourceSave.sourceIds);
      const { heldDestinationKeys = {}, supersededDestinationKeys = [] } = context;
      return {
        unit,
        nextUnit: isEqual(nextUnit, unit) ? unit : nextUnit,
        // The source save wrote a unit without the staged destinations, so the server has revoked
        // any held key it stored. The next Save mints fresh keys and deletes these.
        heldDestinationKeys: undefined,
        supersededDestinationKeys: [
          ...supersededDestinationKeys,
          ...Object.entries(heldDestinationKeys).map(([destinationId, { id: apiKeyId }]) => ({
            destinationId,
            apiKeyId,
          })),
        ],
      };
    }),
    rebaseHistoryOnSavedSource: getPlaceholderFor(createRebaseHistoryOnSavedSourceAction),
    notifySourceSaved: sendTo(
      ({ context }) => context.sourcesRef,
      ({ context }) => ({
        type: 'unit.persisted' as const,
        sourceIds: context.sourceSave?.sourceIds ?? [],
        unitDefinition: context.nextUnit,
        persistedUnitDefinition: context.unit,
        reservedIds: getReservedIds(context),
      })
    ),
    rejectSourceCreate: sendTo(
      ({ context }) => context.sourcesRef,
      ({ context, event }) => ({
        type: 'unit.persistenceFailed' as const,
        sourceIds: event.type === 'unit.changed' && 'sourceIds' in event ? event.sourceIds : [],
        unitDefinition: context.nextUnit,
        persistedUnitDefinition: context.unit,
        message: i18n.translate('xpack.streams.streamDetailCanvas.sourceCreateAfterUnknownSave', {
          defaultMessage:
            'The last save may have gone through. Save the map again or reload it before adding a source.',
        }),
        intent: 'create' as const,
      })
    ),
    notifySourceSaveFailed: sendTo(
      ({ context }) => context.sourcesRef,
      ({ context, event }) => ({
        type: 'unit.persistenceFailed' as const,
        sourceIds: context.sourceSave?.sourceIds ?? [],
        // The other unsaved edits stay, without the source that failed to save.
        unitDefinition: context.nextUnit,
        persistedUnitDefinition: context.unit,
        message: getFormattedError(
          event.type === 'xstate.error.actor.persistSourceCreate' ? event.error : undefined
        ).message,
        intent: 'create' as const,
      })
    ),
    clearSourceSave: assign({ sourceSave: undefined }),
    storeLoadedUnitDefinition: assign(({ context, event }) =>
      event.type === 'xstate.done.actor.loadUnitDefinition'
        ? {
            unit: event.output,
            nextUnit: event.output,
            draftDestinations: {},
            flyoutStagedUnit: undefined,
            routingDiagnostics: [],
            processingDiagnostics: [],
            heldDestinationKeys: undefined,
            supersededDestinationKeys: undefined,
            reservedIds: undefined,
            saveOutcomeUnknown: undefined,
            error: undefined,
          }
        : context
    ),
    // Runs before the store actions, while `context.unit` is still the unit before the save.
    recordAwaitingActivity: assign(({ context, event }) => {
      const saved = getSavedUnit(event);
      if (!saved) {
        return {};
      }
      return {
        awaitingActivity: endUnfedDestinationWaits(
          recordAwaitingActivity(
            context.awaitingActivity,
            getComponentsAwaitingActivity(context.unit, saved),
            Date.now()
          ),
          saved
        ),
      };
    }),
    clearAwaitingActivity: assign(({ context, event }) =>
      event.type === 'component.activityObserved'
        ? {
            awaitingActivity: clearAwaitingActivity(context.awaitingActivity, event.kind, event.id),
          }
        : {}
    ),
    storePersistedUnitDefinition: assign(({ event }) => {
      if (event.type !== 'xstate.done.actor.persistUnitDefinition') {
        return {};
      }
      const { unit, undeletedDestinationKeys } = event.output;
      return {
        unit,
        nextUnit: unit,
        draftDestinations: {},
        flyoutStagedUnit: undefined,
        routingDiagnostics: [],
        processingDiagnostics: [],
        heldDestinationKeys: undefined,
        // The next save tries these deletes again.
        supersededDestinationKeys:
          undeletedDestinationKeys.length > 0 ? undeletedDestinationKeys : undefined,
        reservedIds: undefined,
        saveOutcomeUnknown: undefined,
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
      const saveError = event.error instanceof CanvasSaveError ? event.error : undefined;
      const error = saveError ? saveError.cause : event.error;
      return {
        routingDiagnostics: getRoutingDiagnostics(error, context.nextUnit),
        processingDiagnostics: getProcessingDiagnostics(error, context.nextUnit),
        ...(saveError
          ? {
              heldDestinationKeys: saveError.destinationKeys.held,
              supersededDestinationKeys: saveError.destinationKeys.superseded,
              // A later rejected save does not undo an earlier one that may have landed.
              saveOutcomeUnknown: context.saveOutcomeUnknown || saveError.mayHaveLanded,
            }
          : {}),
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
    /** Runs before each edit, so ids it removes from `nextUnit` stay reserved. */
    reserveComponentIds: assign(({ context }) => ({ reservedIds: getReservedIds(context) })),
    syncNextUnitToSources: sendTo(
      ({ context }) => context.sourcesRef,
      ({ context }) => ({
        type: 'unit.loaded' as const,
        unitDefinition: context.nextUnit,
        persistedUnitDefinition: context.unit,
        reservedIds: getReservedIds(context),
      })
    ),
    syncNextUnitToDestinations: sendTo(
      ({ context }) => context.destinationsRef,
      ({ context }) => ({
        type: 'unit.loaded' as const,
        unitDefinition: context.nextUnit,
        persistedUnitDefinition: context.unit,
        reservedIds: getReservedIds(context),
      })
    ),
    notifyRoutingStaged,
    rejectMissingRoutingSave,
    rejectBusyRoutingSave,
  },
  guards: {
    canSaveUnit: ({ context }) =>
      context.unit !== context.nextUnit &&
      !context.destinationsRef.getSnapshot().matches({ configuring: 'preparingApiKey' }),
    canEditUnit: and([
      not(stateIn({ ready: { unit: 'validating' } })),
      not(stateIn({ ready: { unit: 'persisting' } })),
      not(stateIn({ ready: { unit: 'savingSource' } })),
    ]),
    isSourceCreate: ({ event }) =>
      event.type === 'unit.changed' && event.intent === 'create' && 'sourceIds' in event,
    isSaveOutcomeUnknown: ({ context }) => context.saveOutcomeUnknown === true,
    isDestinationCreate: ({ event }) =>
      event.type === 'unit.changed' && event.intent === 'create' && 'destinationIds' in event,
    canApplyProcessingDraft,
    processingDraftChangesUnit,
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
        'component.activityObserved': {
          actions: 'clearAwaitingActivity',
        },
        'unit.stage': {
          guard: 'canEditUnit',
          actions: [
            'reserveComponentIds',
            'storeNextUnit',
            'syncNextUnitToSources',
            'syncNextUnitToDestinations',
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
              'reserveComponentIds',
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
            guard: and(['canEditUnit', 'canApplyProcessingDraft', 'processingDraftChangesUnit']),
            actions: ['recordHistory', ...APPLY_PROCESSING_DRAFT],
          },
          {
            guard: and(['canEditUnit', 'canApplyProcessingDraft']),
            actions: APPLY_PROCESSING_DRAFT,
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
                    heldDestinationKeys: context.heldDestinationKeys ?? {},
                    supersededDestinationKeys: context.supersededDestinationKeys ?? [],
                    destinationKeysToCreate: destinations.flatMap(({ id }) => {
                      const patterns = context.draftDestinations[id]?.apiKeyPatterns;
                      return patterns ? [{ id, patterns }] : [];
                    }),
                  };
                },
                onDone: {
                  target: 'ready',
                  actions: [
                    'recordAwaitingActivity',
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
            savingSource: {
              entry: ['notifySourcesUnitSaveStarted', 'notifyDestinationsUnitSaveStarted'],
              invoke: {
                id: 'persistSourceCreate',
                src: 'persistSourceCreate',
                input: ({ context }) => {
                  if (!context.sourceSave) {
                    throw new Error('Cannot save a source without a source create');
                  }
                  return { unit: context.sourceSave.unit };
                },
                onDone: {
                  target: 'ready',
                  actions: [
                    'recordAwaitingActivity',
                    'rebaseHistoryOnSavedSource',
                    'storeSavedSource',
                    'notifySourceSaved',
                    'syncNextUnitToDestinations',
                    'clearSourceSave',
                  ],
                },
                onError: {
                  target: 'ready',
                  actions: ['notifySourceSaveFailed', 'clearSourceSave'],
                },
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
      // Kept in the Canvas parent so API-backed coordinates can be loaded and
      // persisted alongside the unit without changing the graph components.
      nodePositions: {},
      error: undefined,
      sourcesRef: spawn('sourcesMachine', {
        input: {
          unitDefinition,
          metadataBySourceId: {},
          parentRef: self,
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
        loadUnitDefinition,
        apiKeyGenerationDeps,
      }),
      persistSourceCreate: createPersistSourceCreateActor({ persistUnitDefinition }),
    },
    actions: {
      syncUrlState: createUrlSyncAction({ urlStateStorageContainer }),
      notifyUnitFailure: createNotifyUnitFailureAction({ core }),
      notifyUnitSaved: createNotifyUnitSavedAction({ core }),
      recordHistory: createRecordHistoryAction(createHistoryRef),
      resetHistory: createResetHistoryAction(createHistoryRef),
      rebaseHistoryOnSavedSource: createRebaseHistoryOnSavedSourceAction(createHistoryRef),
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
          'Connect each processing node to a destination before saving. To remove a processing node, delete all of its processors.',
      })
    );
  }
  if (unconnected.some(({ reason }) => reason === UNCONNECTED_PIPELINE_REASON.noSource)) {
    throw new Error(
      i18n.translate('xpack.streams.streamDetailCanvas.unreachableProcessingErrorMessage', {
        defaultMessage:
          'Connect a source or a routing rule to each processing and routing node before saving. To remove a processing node, delete all of its processors.',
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
  loadUnitDefinition,
  apiKeyGenerationDeps,
}: Pick<
  CanvasStateServiceDeps,
  'persistUnitDefinition' | 'loadUnitDefinition' | 'apiKeyGenerationDeps'
>) {
  const services = createDestinationApiKeyServices(apiKeyGenerationDeps);
  /** Resolves the keys that could not be deleted. */
  const deleteKeys = async (keys: DestinationKeyRef[]): Promise<DestinationKeyRef[]> => {
    const results = await Promise.allSettled(
      keys.map(({ destinationId, apiKeyId }) => services.delete(destinationId, apiKeyId))
    );
    return keys.filter((_, index) => results[index].status === 'rejected');
  };
  /** The sent keys a retry may reuse: all of them unless the save surely did not land. */
  const getKeysToHold = async (
    error: unknown,
    sent: Record<string, HeldDestinationKey>
  ): Promise<DestinationKeyState> => {
    // Without a Kibana error response the PUT may still land.
    if (!isKibanaErrorResponse(error) || Object.keys(sent).length === 0) {
      return { held: sent, superseded: [] };
    }
    const stored = await loadUnitDefinition().catch(() => undefined);
    if (!stored) {
      return { held: sent, superseded: [] };
    }
    const storedIds = new Set(getUnitDestinations(stored).map(({ id }) => id));
    const unused = Object.entries(sent)
      .filter(([destinationId]) => !storedIds.has(destinationId))
      .map(([destinationId, { id: apiKeyId }]) => ({ destinationId, apiKeyId }));
    return {
      held: Object.fromEntries(
        Object.entries(sent).filter(([destinationId]) => storedIds.has(destinationId))
      ),
      // A delete whose response was lost may still have revoked the key, so it is never sent again.
      superseded: await deleteKeys(unused),
    };
  };

  return fromPromise(
    async ({
      input: {
        unit,
        secrets,
        destinationKeysToCreate,
        heldDestinationKeys,
        supersededDestinationKeys,
      },
    }: {
      input: {
        unit: Unit;
        secrets: NonNullable<Parameters<UnitRepository['persist']>[1]>;
        destinationKeysToCreate: Array<{ id: string; patterns: string[] }>;
        heldDestinationKeys: Record<string, HeldDestinationKey>;
        supersededDestinationKeys: DestinationKeyRef[];
      };
    }): Promise<CanvasSaveResult> => {
      const secretsToSave = { ...secrets };
      const sent: Record<string, HeldDestinationKey> = {};
      const minted: DestinationKeyRef[] = [];
      const keyIds = new Set(destinationKeysToCreate.map(({ id }) => id));
      const reusable = Object.fromEntries(
        Object.entries(heldDestinationKeys).filter(([destinationId]) => keyIds.has(destinationId))
      );
      // A held key of a destination this save leaves out is unused once a save lands.
      const supersededBefore = [
        ...supersededDestinationKeys,
        ...Object.entries(heldDestinationKeys)
          .filter(([destinationId]) => !keyIds.has(destinationId))
          .map(([destinationId, { id: apiKeyId }]) => ({ destinationId, apiKeyId })),
      ];
      const superseded = [...supersededBefore];
      try {
        for (const { id, patterns } of destinationKeysToCreate) {
          const held = reusable[id];
          if (held && Date.now() - held.mintedAt < HELD_DESTINATION_KEY_REUSE_MS) {
            sent[id] = held;
          } else {
            if (held) {
              superseded.push({ destinationId: id, apiKeyId: held.id });
            }
            const mintedAt = Date.now();
            const { id: apiKeyId, encoded } = await services.generate(id, patterns);
            sent[id] = { id: apiKeyId, encoded, mintedAt };
            minted.push({ destinationId: id, apiKeyId });
          }
          secretsToSave[localElasticsearchCredentialName(id)] = sent[id].encoded;
        }
      } catch (error) {
        // No PUT carried the keys minted here, so no saved destination uses them.
        await deleteKeys(minted);
        throw new CanvasSaveError({ held: reusable, superseded: supersededBefore }, false, {
          cause: error,
        });
      }

      let saved: Unit;
      try {
        saved = await persistUnitDefinition(
          unit,
          Object.keys(secretsToSave).length > 0 ? secretsToSave : undefined
        );
      } catch (error) {
        const kept = await getKeysToHold(error, sent);
        throw new CanvasSaveError(
          { held: kept.held, superseded: [...superseded, ...kept.superseded] },
          !isKibanaErrorResponse(error),
          { cause: error }
        );
      }
      // The saved destinations use the keys just sent, so the replaced ones are unused.
      return { unit: saved, undeletedDestinationKeys: await deleteKeys(superseded) };
    }
  );
}

function createPersistSourceCreateActor({
  persistUnitDefinition,
}: Pick<CanvasStateServiceDeps, 'persistUnitDefinition'>) {
  return fromPromise(async ({ input }: { input: { unit: Unit } }) =>
    persistUnitDefinition(input.unit)
  );
}

function createRebaseHistoryOnSavedSourceAction(createHistoryRef: CanvasCreateHistoryRef) {
  return ({ context, event }: ActionArgs<CanvasState, CanvasUrlEvent, CanvasUrlEvent>) => {
    const sourceIds = context.sourceSave?.sourceIds;
    if (event.type !== 'xstate.done.actor.persistSourceCreate' || !sourceIds) {
      return;
    }
    // An older step without the source would delete it on the next Save.
    createHistoryRef.current.rebase((snapshot) => ({
      ...snapshot,
      unit: applySourceCreate(snapshot.unit, event.output, sourceIds),
    }));
  };
}

function createRecordHistoryAction(createHistoryRef: CanvasCreateHistoryRef) {
  return () => createHistoryRef.current.record();
}

function createResetHistoryAction(createHistoryRef: CanvasCreateHistoryRef) {
  return () => createHistoryRef.current.reset();
}

function createNotifyUnitSavedAction({ core }: Pick<CanvasStateServiceDeps, 'core'>) {
  return ({ event }: ActionArgs<CanvasState, CanvasUrlEvent, CanvasUrlEvent>) => {
    core.notifications.toasts.addSuccess({
      title: i18n.translate('xpack.streams.streamDetailCanvas.mapSavedSuccessTitle', {
        defaultMessage: 'Map saved',
      }),
    });
    if (
      event.type === 'xstate.done.actor.persistUnitDefinition' &&
      event.output.undeletedDestinationKeys.length > 0
    ) {
      notifyApiKeysMayRemain(core.notifications.toasts);
    }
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
