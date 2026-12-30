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
import {
  createSourcesMachineImplementations,
  sourcesStateMachine,
} from '../../../../streams_layout/sources/state_machines/sources_state_machine';
import {
  createDefaultUnit,
  isKibanaErrorResponse,
  type UnitRepository,
} from '../../../../../services/unit_repository';
import { diffUnits } from '../../../../../services/unit_changes';
import { getUnitProblems } from '../../../../../services/unit_problems';
import { usedComponentIds } from '../../../../../services/unit_pipeline';
import {
  getProcessingDiagnostics,
  getRoutingDiagnostics,
  traceProcessingDiagnostics,
  traceRoutingDiagnostics,
} from '../../../../../services/unit_diagnostics';
import { getFormattedError } from '../../../../../util/errors';
import {
  createTrackProcessingStepAddedAction,
  createTrackRoutingNodeAddedAction,
  createTrackSaveAttemptedAction,
  createTrackSaveFailedAction,
  createTrackUnitDiscardedAction,
  createTrackUnitSavedAction,
} from './canvas_telemetry_actions';
import { getUnitSaveRequest, type UnitSaveRequest } from './unit_save_request';
import { getSavedUnitChangedText, getSavedUnitChangedTitle } from './saved_unit_changed';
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
  'trackProcessingStepAdded',
  'reserveComponentIds',
  'stageProcessingDraft',
  'markFlyoutStagedUnit',
  'syncNextUnitToSources',
  'syncNextUnitToDestinations',
  'notifyProcessingSaved',
  ...CLOSE_PROCESSING_FLYOUT,
  'raiseUnitEdited',
] as const;

const SAVE_FAILURE_TRANSITION = {
  target: 'saveFailed',
  actions: ['trackSaveFailed', 'storeUnitFailure', 'storeSaveDiagnostics', 'notifyUnitFailure'],
} as const;

const FINISH_DISCARD = [
  'syncNextUnitToSources',
  'syncNextUnitToDestinations',
  ...CLOSE_PROCESSING_FLYOUT,
  ...CLOSE_ROUTING_FLYOUT,
  'resetHistory',
] as const;

const DISCARD_LOCALLY = ['discardLocally', ...FINISH_DISCARD] as const;

const DISCARD_TRANSITIONS = [
  {
    guard: and(['hasUnitChanges', 'isDestinationKeyIdle', 'saveOutcomeUnknown']),
    target: 'discarding',
  },
  {
    guard: and(['hasUnitChanges', 'isDestinationKeyIdle']),
    target: 'ready',
    actions: ['trackUnitDiscarded', ...DISCARD_LOCALLY],
  },
] as const;

const RESYNC_TRANSITION = { guard: 'shouldResyncSavedUnit', target: 'resyncing' } as const;

/** Whether the Map has changes that Save would store or Discard would drop. */
export const hasUnitChanges = ({ unit, nextUnit, routingSignalEdits }: CanvasState): boolean =>
  diffUnits(unit, nextUnit, { routingSignalEdits }).length > 0;

const contextForStoredUnit = ({ unit }: CanvasSaveResult): Partial<CanvasState> => ({
  unit,
  nextUnit: unit,
  draftDestinations: {},
  flyoutStagedUnit: undefined,
  routingDiagnostics: [],
  processingDiagnostics: [],
  reservedIds: undefined,
  routingSignalEdits: undefined,
  saveOutcomeUnknown: undefined,
  savedUnitChangedOnDiscard: undefined,
  error: undefined,
});

/** Ids that were on the Map since the last save or load. Undo and Redo can bring any of them back. */
const getReservedIds = ({ reservedIds = [], nextUnit }: CanvasState): string[] => [
  ...new Set([...reservedIds, ...collectUnitComponentIds(nextUnit.unit)]),
];

const COMPONENT_CHANGE_TRANSITIONS = [
  {
    guard: 'isSourceCreate',
    actions: [
      'recordHistory',
      'reserveComponentIds',
      'storeNextUnit',
      'notifySourceStaged',
      'syncNextUnitToDestinations',
      'raiseUnitEdited',
    ],
  },
  {
    guard: 'isDestinationCreate',
    actions: [
      'recordHistory',
      'reserveComponentIds',
      'storeNextUnit',
      'storeDraftDestinationCredentials',
      'notifyDestinationStaged',
      'syncNextUnitToSources',
      'raiseUnitEdited',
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
    restoreRoutingSignalEdits: assign(({ event }) =>
      event.type === 'unit.restore' ? { routingSignalEdits: event.routingSignalEdits } : {}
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
          [id]: { secrets: event.secrets },
        },
      };
    }),
    storeNextUnit: assign(({ context, event }) =>
      event.type === 'unit.stage' || event.type === 'unit.restore' || event.type === 'unit.changed'
        ? {
            nextUnit: isEqual(event.unitDefinition, context.unit)
              ? context.unit
              : event.unitDefinition,
            savedUnitChangedOnDiscard: undefined,
            error: undefined,
          }
        : {}
    ),
    storeDiscardedUnitChange: assign(({ context, event }) =>
      event.type === 'xstate.done.actor.loadUnitDefinition'
        ? { savedUnitChangedOnDiscard: isEqual(event.output, context.unit) ? undefined : true }
        : {}
    ),
    notifySavedUnitChanged: getPlaceholderFor(createNotifySavedUnitChangedAction),
    raiseUnitEdited: raise({ type: 'unit.edited' }),
    storeLoadedUnitDefinition: assign(({ context, event }) => {
      if (event.type !== 'xstate.done.actor.loadUnitDefinition') {
        return context;
      }
      return {
        unit: event.output,
        nextUnit: event.output,
        draftDestinations: {},
        flyoutStagedUnit: undefined,
        routingDiagnostics: [],
        processingDiagnostics: [],
        reservedIds: undefined,
        routingSignalEdits: undefined,
        saveOutcomeUnknown: undefined,
        discardError: undefined,
        error: undefined,
      };
    }),
    storePersistedUnitDefinition: assign(({ event }) =>
      event.type === 'xstate.done.actor.persistUnitDefinition'
        ? contextForStoredUnit(event.output)
        : {}
    ),
    discardLocally: assign(({ context }) => ({
      nextUnit: context.unit,
      draftDestinations: {},
      flyoutStagedUnit: undefined,
      routingDiagnostics: [],
      processingDiagnostics: [],
      reservedIds: undefined,
      routingSignalEdits: undefined,
      discardError: undefined,
      savedUnitChangedOnDiscard: undefined,
      error: undefined,
    })),
    clearDiscardError: assign({ discardError: undefined }),
    storeDiscardFailure: assign({
      discardError: ({ event }) =>
        event.type === 'xstate.error.actor.loadUnitDefinition'
          ? getFormattedError(event.error)
          : undefined,
    }),
    storeSaveDiagnostics: assign(({ context, event }) => {
      if (
        event.type !== 'xstate.error.actor.validateUnitDefinition' &&
        event.type !== 'xstate.error.actor.persistUnitDefinition'
      ) {
        return {};
      }
      const { error } = event;
      return {
        routingDiagnostics: getRoutingDiagnostics(error, context.nextUnit),
        processingDiagnostics: getProcessingDiagnostics(error, context.nextUnit),
        ...(event.type === 'xstate.error.actor.persistUnitDefinition'
          ? {
              // Without a Kibana error response the PUT may still land. A later rejected save
              // does not undo an earlier one that may have landed.
              saveOutcomeUnknown: context.saveOutcomeUnknown || !isKibanaErrorResponse(error),
            }
          : {}),
      };
    }),
    storeCheckDiagnostics: assign(({ context, event }) =>
      event.type === 'unit.check.invalid'
        ? {
            routingDiagnostics: traceRoutingDiagnostics(event.diagnostics, context.nextUnit),
            processingDiagnostics: traceProcessingDiagnostics(event.diagnostics, context.nextUnit),
          }
        : {}
    ),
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
    trackRoutingNodeAdded: getPlaceholderFor(createTrackRoutingNodeAddedAction),
    trackProcessingStepAdded: getPlaceholderFor(createTrackProcessingStepAddedAction),
    trackSaveAttempted: getPlaceholderFor(createTrackSaveAttemptedAction),
    trackUnitSaved: getPlaceholderFor(createTrackUnitSavedAction),
    trackSaveFailed: getPlaceholderFor(createTrackSaveFailedAction),
    trackUnitDiscarded: getPlaceholderFor(createTrackUnitDiscardedAction),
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
    notifySourceStaged: sendTo(
      ({ context }) => context.sourcesRef,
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
    canSaveUnit: and(['hasUnitChanges', 'isDestinationKeyIdle']),
    hasUnitChanges: ({ context }) => hasUnitChanges(context),
    /** A local Discard would rest on a saved unit that the unanswered Save may have replaced. */
    saveOutcomeUnknown: ({ context }) => context.saveOutcomeUnknown === true,
    /** With no changes left, Discard and the leave prompt are off, so only a reload shows what the Save did. */
    shouldResyncSavedUnit: and([
      'saveOutcomeUnknown',
      not('hasUnitChanges'),
      'isDestinationKeyIdle',
    ]),
    isDestinationKeyIdle: ({ context }) => {
      const destinations = context.destinationsRef.getSnapshot();
      return (
        !destinations.matches({ configuring: 'preparingApiKey' }) &&
        !destinations.matches({ configuring: 'checkingRemoteDestination' })
      );
    },
    canEditUnit: and([
      not(stateIn({ ready: { unit: 'validating' } })),
      not(stateIn({ ready: { unit: 'persisting' } })),
      not(stateIn({ ready: { unit: 'discarding' } })),
      not(stateIn({ ready: { unit: 'reloading' } })),
      not(stateIn({ ready: { unit: 'resyncing' } })),
    ]),
    isSourceCreate: ({ event }) =>
      event.type === 'unit.changed' && event.intent === 'create' && 'sourceIds' in event,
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
        'unit.check.invalid': {
          actions: 'storeCheckDiagnostics',
        },
        'unit.stage': {
          guard: 'canEditUnit',
          actions: [
            'reserveComponentIds',
            'storeNextUnit',
            'syncNextUnitToSources',
            'syncNextUnitToDestinations',
            'raiseUnitEdited',
          ],
        },
        'unit.restore': {
          guard: 'canEditUnit',
          actions: [
            'reserveComponentIds',
            'storeNextUnit',
            'restoreRoutingSignalEdits',
            'syncNextUnitToSources',
            'syncNextUnitToDestinations',
            'raiseUnitEdited',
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
              'trackRoutingNodeAdded',
              'reserveComponentIds',
              'stageRoutingDraft',
              'markFlyoutStagedUnit',
              'syncNextUnitToSources',
              'syncNextUnitToDestinations',
              'notifyRoutingStaged',
              ...CLOSE_ROUTING_FLYOUT,
              'raiseUnitEdited',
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
                'unit.edited': RESYNC_TRANSITION,
                'unit.save': {
                  guard: 'canSaveUnit',
                  target: 'validating',
                  actions: 'trackSaveAttempted',
                },
                'unit.discard': DISCARD_TRANSITIONS,
                'unit.reload': { target: 'reloading' },
              },
            },
            // An edit back to the saved unit after an unanswered Save. Not a Discard: a failure
            // keeps the outcome unknown and stays silent.
            resyncing: {
              entry: ['notifySourcesUnitSaveStarted', 'notifyDestinationsUnitSaveStarted'],
              invoke: {
                id: 'loadUnitDefinition',
                src: 'loadUnitDefinition',
                onDone: {
                  target: 'ready',
                  actions: [
                    'storeDiscardedUnitChange',
                    'storeLoadedUnitDefinition',
                    ...FINISH_DISCARD,
                    'notifySavedUnitChanged',
                  ],
                },
                onError: { target: 'ready' },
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
                input: ({ context }) => getUnitSaveRequest(context),
                onDone: {
                  target: 'ready',
                  actions: [
                    'trackUnitSaved',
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
            discarding: {
              entry: [
                'clearDiscardError',
                'notifySourcesUnitSaveStarted',
                'notifyDestinationsUnitSaveStarted',
              ],
              invoke: {
                id: 'loadUnitDefinition',
                src: 'loadUnitDefinition',
                onDone: {
                  target: 'ready',
                  actions: [
                    'trackUnitDiscarded',
                    'storeDiscardedUnitChange',
                    'storeLoadedUnitDefinition',
                    ...FINISH_DISCARD,
                    'notifySavedUnitChanged',
                  ],
                },
                onError: { target: 'ready', actions: 'storeDiscardFailure' },
              },
            },
            saveFailed: {
              entry: ['notifySourcesUnitSaveFinished', 'notifyDestinationsUnitSaveFinished'],
              on: {
                'unit.changed': COMPONENT_CHANGE_TRANSITIONS,
                'unit.edited': RESYNC_TRANSITION,
                'unit.save': {
                  guard: 'canSaveUnit',
                  target: 'validating',
                  actions: 'trackSaveAttempted',
                },
                'unit.discard': DISCARD_TRANSITIONS,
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
          checkRemoteBeforeStaging: true,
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
  telemetryClient,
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
      persistUnitDefinition: createPersistUnitDefinitionActor({ persistUnitDefinition }),
    },
    actions: {
      syncUrlState: createUrlSyncAction({ urlStateStorageContainer }),
      notifyUnitFailure: createNotifyUnitFailureAction({ core }),
      notifyUnitSaved: createNotifyUnitSavedAction({ core }),
      trackRoutingNodeAdded: createTrackRoutingNodeAddedAction({ telemetryClient }),
      trackProcessingStepAdded: createTrackProcessingStepAddedAction({ telemetryClient }),
      trackSaveAttempted: createTrackSaveAttemptedAction({ telemetryClient }),
      trackUnitSaved: createTrackUnitSavedAction({ telemetryClient }),
      trackSaveFailed: createTrackSaveFailedAction({ telemetryClient }),
      trackUnitDiscarded: createTrackUnitDiscardedAction({ telemetryClient }),
      notifySavedUnitChanged: createNotifySavedUnitChangedAction({ core }),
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
  const [problem] = getUnitProblems(unitDefinition);
  if (problem) {
    throw new Error(problem.message);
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
}: Pick<CanvasStateServiceDeps, 'persistUnitDefinition'>) {
  return fromPromise(
    async ({
      input: { unit, secrets },
    }: {
      input: UnitSaveRequest;
    }): Promise<CanvasSaveResult> => ({
      unit: await persistUnitDefinition(
        unit,
        Object.keys(secrets).length > 0 ? secrets : undefined
      ),
    })
  );
}

function createRecordHistoryAction(createHistoryRef: CanvasCreateHistoryRef) {
  return () => createHistoryRef.current.record();
}

function createResetHistoryAction(createHistoryRef: CanvasCreateHistoryRef) {
  return () => createHistoryRef.current.reset();
}

function createNotifyUnitSavedAction({ core }: Pick<CanvasStateServiceDeps, 'core'>) {
  return () => {
    core.notifications.toasts.addSuccess({
      title: i18n.translate('xpack.streams.streamDetailCanvas.mapSavedSuccessTitle', {
        defaultMessage: 'Map saved',
      }),
    });
  };
}

function createNotifySavedUnitChangedAction({ core }: Pick<CanvasStateServiceDeps, 'core'>) {
  return ({ context }: ActionArgs<CanvasState, CanvasUrlEvent, CanvasUrlEvent>) => {
    if (!context.savedUnitChangedOnDiscard) {
      return;
    }
    core.notifications.toasts.addWarning({
      title: getSavedUnitChangedTitle(),
      text: getSavedUnitChangedText(),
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
