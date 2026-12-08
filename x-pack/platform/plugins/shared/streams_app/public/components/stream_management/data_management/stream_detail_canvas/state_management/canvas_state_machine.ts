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
  getUnitSources,
  withUnitSources,
  type UnitSource,
} from '../../../../streams_layout/sources/source_models';
import {
  createSourcesMachineImplementations,
  sourcesStateMachine,
} from '../../../../streams_layout/sources/state_machines/sources_state_machine';
import {
  createDefaultUnit,
  isKibanaErrorResponse,
  type Unit,
  type UnitRepository,
} from '../../../../../services/unit_repository';
import {
  applySourceCreate,
  getSourceCreationId,
  isSameUnit,
  withCreatedSourceIds,
} from '../../../../../services/unit_component_save';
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
import { CanvasDiscardError } from './canvas_discard_error';
import { getUnitSaveRequest, type UnitSaveRequest } from './unit_save_request';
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
  type CanvasDiscardResult,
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
    guard: and([
      'hasUnitChanges',
      'isDestinationKeyIdle',
      'isSourceKeyIdle',
      'needsDiscardRequest',
    ]),
    target: 'discarding',
  },
  {
    guard: and(['hasUnitChanges', 'isDestinationKeyIdle', 'isSourceKeyIdle']),
    target: 'ready',
    actions: DISCARD_LOCALLY,
  },
] as const;

/** Whether the Map has changes that Save would store or Discard would drop. */
export const hasUnitChanges = ({
  unit,
  nextUnit,
  newSourceIds = [],
  routingSignalEdits,
}: CanvasState): boolean =>
  diffUnits(unit, nextUnit, { newSourceIds, routingSignalEdits }).length > 0;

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
  newSourceIds: undefined,
  discardUnconfirmed: undefined,
  error: undefined,
});

/**
 * Compares everything a caller can author on a source, so another caller's edit makes it not
 * ours. Signal order does not count.
 */
const isSameCreatedSource = (stored: UnitSource, created: UnitSource): boolean =>
  stored.id === created.id &&
  stored.type === created.type &&
  stored.name === created.name &&
  stored.description === created.description &&
  stored.path_template === created.path_template &&
  isEqual(stored.config, created.config) &&
  isEqual([...stored.supported_telemetry].sort(), [...created.supported_telemetry].sort());

/** Whether `stored` still has the source this tab created on `created`, not one created again. */
const isOwnCreatedSource = (stored: Unit, created: Unit, sourceId: string): boolean => {
  const ours = getUnitSources(created).find(({ id }) => id === sourceId);
  const theirs = getUnitSources(stored).find(({ id }) => id === sourceId);
  const creationId = getSourceCreationId(created, sourceId);
  return (
    ours !== undefined &&
    theirs !== undefined &&
    isSameCreatedSource(theirs, ours) &&
    creationId !== undefined &&
    creationId === getSourceCreationId(stored, sourceId)
  );
};

/** New sources on `unit` that no pipeline reads from. A referenced one means a Save stored it. */
const getUnreferencedSourceIds = (unit: Unit, sourceIds: readonly string[]): string[] => {
  const stored = new Set(getUnitSources(unit).map(({ id }) => id));
  const referenced = new Set(
    unit.unit.pipelines.flatMap(({ config }) =>
      config.flatMap((entry) => (entry.name === 'sources' ? entry.value : []))
    )
  );
  return sourceIds.filter((id) => stored.has(id) && !referenced.has(id));
};

/**
 * After a Discard PUT that got no answer, the new sources the reload still finds unconnected. A
 * source another tab put under the same id is not ours, so a later Discard must not delete it.
 */
const getUnconfirmedNewSourceIds = (context: CanvasState, loaded: Unit): string[] | undefined => {
  if (!context.discardUnconfirmed) {
    return undefined;
  }
  const ownIds = (context.newSourceIds ?? []).filter((id) =>
    isOwnCreatedSource(loaded, context.unit, id)
  );
  const kept = getUnreferencedSourceIds(loaded, ownIds);
  return kept.length > 0 ? kept : undefined;
};

/** Ids that were on the Map since the last save or load. Undo and Redo can bring any of them back. */
const getReservedIds = ({ reservedIds = [], nextUnit }: CanvasState): string[] => [
  ...new Set([...reservedIds, ...collectUnitComponentIds(nextUnit.unit)]),
];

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
    discardUnitChanges: getPlaceholderFor(createDiscardUnitChangesActor),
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
            nextUnit: isSameUnit(event.unitDefinition, context.unit)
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
      const unit = withCreatedSourceIds(event.output, context.unit);
      const nextUnit = applySourceCreate(context.nextUnit, unit, context.sourceSave.sourceIds);
      const { newSourceIds = [] } = context;
      return {
        unit,
        nextUnit: isSameUnit(nextUnit, unit) ? unit : nextUnit,
        newSourceIds: [...new Set([...newSourceIds, ...context.sourceSave.sourceIds])],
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
        message: context.discardUnconfirmed
          ? i18n.translate('xpack.streams.streamDetailCanvas.sourceCreateAfterUnknownDiscard', {
              defaultMessage:
                "Couldn't confirm the last discard. Discard the changes again before adding a source.",
            })
          : i18n.translate('xpack.streams.streamDetailCanvas.sourceCreateAfterUnknownSave', {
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
    storeLoadedUnitDefinition: assign(({ context, event }) => {
      if (event.type !== 'xstate.done.actor.loadUnitDefinition') {
        return context;
      }
      const newSourceIds = getUnconfirmedNewSourceIds(context, event.output);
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
        newSourceIds,
        discardError: undefined,
        // The unanswered Discard PUT may still delete these sources, so a Save must wait.
        discardUnconfirmed: newSourceIds ? true : undefined,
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
      error: undefined,
    })),
    clearDiscardError: assign({ discardError: undefined }),
    storeDiscardedUnit: assign(({ event }) =>
      event.type === 'xstate.done.actor.discardUnitChanges'
        ? contextForStoredUnit(event.output)
        : {}
    ),
    storeDiscardFailure: assign({
      discardError: ({ event }) =>
        event.type === 'xstate.error.actor.discardUnitChanges' ||
        event.type === 'xstate.error.actor.loadUnitDefinition'
          ? getFormattedError(
              event.error instanceof CanvasDiscardError ? event.error.cause : event.error
            )
          : undefined,
    }),
    markDiscardUnconfirmed: assign({ discardUnconfirmed: true }),
    notifyDiscardUnconfirmed: getPlaceholderFor(createNotifyDiscardUnconfirmedAction),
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
    notifyDiscardKeptSources: getPlaceholderFor(createNotifyDiscardKeptSourcesAction),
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
    // A Save after an unconfirmed Discard could put back the sources that Discard deleted.
    canSaveUnit: and(['hasUnitChanges', 'isDestinationKeyIdle', not('isDiscardUnconfirmed')]),
    hasUnitChanges: ({ context }) => hasUnitChanges(context),
    /** A local Discard would leave new sources behind, or rest on a stale saved unit. */
    needsDiscardRequest: ({ context }) =>
      (context.newSourceIds ?? []).length > 0 ||
      context.saveOutcomeUnknown === true ||
      context.discardUnconfirmed === true,
    isDiscardUnconfirmed: ({ context }) => context.discardUnconfirmed === true,
    keepsUnconfirmedNewSources: ({ context, event }) =>
      event.type === 'xstate.done.actor.loadUnitDefinition' &&
      getUnconfirmedNewSourceIds(context, event.output) !== undefined,
    isDestinationKeyIdle: ({ context }) => {
      const destinations = context.destinationsRef.getSnapshot();
      return (
        !destinations.matches({ configuring: 'preparingApiKey' }) &&
        !destinations.matches({ configuring: 'checkingRemoteDestination' })
      );
    },
    /** A Discard could delete the source whose key is still being generated. */
    isSourceKeyIdle: ({ context }) => {
      const sources = context.sourcesRef.getSnapshot();
      return (
        !sources.matches({ configuring: { apiKey: 'generating' } }) &&
        !sources.matches({ flyout: { apiKey: 'generating' } })
      );
    },
    isDiscardOutcomeUnknown: ({ event }) =>
      event.type === 'xstate.error.actor.discardUnitChanges' &&
      event.error instanceof CanvasDiscardError &&
      event.error.mayHaveLanded,
    canEditUnit: and([
      not(stateIn({ ready: { unit: 'validating' } })),
      not(stateIn({ ready: { unit: 'persisting' } })),
      not(stateIn({ ready: { unit: 'savingSource' } })),
      not(stateIn({ ready: { unit: 'discarding' } })),
      not(stateIn({ ready: { unit: 'reloading' } })),
    ]),
    isSourceCreate: ({ event }) =>
      event.type === 'unit.changed' && event.intent === 'create' && 'sourceIds' in event,
    /** The stored unit may differ from `context.unit`, so a PUT built on it could undo that change. */
    isSaveOutcomeUnknown: ({ context }) =>
      context.saveOutcomeUnknown === true || context.discardUnconfirmed === true,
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
                'unit.discard': DISCARD_TRANSITIONS,
                'unit.reload': { target: 'reloading' },
              },
            },
            reloading: {
              entry: ['notifySourcesUnitSaveStarted', 'notifyDestinationsUnitSaveStarted'],
              invoke: {
                id: 'loadUnitDefinition',
                src: 'loadUnitDefinition',
                onDone: [
                  {
                    guard: 'keepsUnconfirmedNewSources',
                    target: 'ready',
                    actions: [
                      'notifyDiscardUnconfirmed',
                      'notifyDiscardKeptSources',
                      'storeLoadedUnitDefinition',
                      ...FINISH_DISCARD,
                    ],
                  },
                  {
                    guard: 'isDiscardUnconfirmed',
                    target: 'ready',
                    actions: [
                      'notifyDiscardKeptSources',
                      'storeLoadedUnitDefinition',
                      ...FINISH_DISCARD,
                    ],
                  },
                  {
                    target: 'ready',
                    actions: [
                      'storeLoadedUnitDefinition',
                      'syncNextUnitToSources',
                      'syncNextUnitToDestinations',
                      'resetHistory',
                    ],
                  },
                ],
                onError: [
                  // The Discard confirmation stays open with the error, and a retry loads again.
                  {
                    guard: 'isDiscardUnconfirmed',
                    target: 'ready',
                    actions: 'storeDiscardFailure',
                  },
                  { target: 'reloadFailed', actions: ['storeUnitFailure', 'notifyUnitFailure'] },
                ],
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
            discarding: {
              entry: [
                'clearDiscardError',
                'notifySourcesUnitSaveStarted',
                'notifyDestinationsUnitSaveStarted',
              ],
              invoke: {
                id: 'discardUnitChanges',
                src: 'discardUnitChanges',
                input: ({ context }) => ({
                  created: context.unit,
                  newSourceIds: context.newSourceIds ?? [],
                }),
                onDone: {
                  target: 'ready',
                  actions: ['notifyDiscardKeptSources', 'storeDiscardedUnit', ...FINISH_DISCARD],
                },
                onError: [
                  {
                    guard: 'isDiscardOutcomeUnknown',
                    target: 'reloading',
                    actions: 'markDiscardUnconfirmed',
                  },
                  { target: 'ready', actions: 'storeDiscardFailure' },
                ],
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
      persistSourceCreate: createPersistSourceCreateActor({ persistUnitDefinition }),
      discardUnitChanges: createDiscardUnitChangesActor({
        loadUnitDefinition,
        persistUnitDefinition,
      }),
    },
    actions: {
      syncUrlState: createUrlSyncAction({ urlStateStorageContainer }),
      notifyUnitFailure: createNotifyUnitFailureAction({ core }),
      notifyDiscardUnconfirmed: createNotifyDiscardUnconfirmedAction({ core }),
      notifyUnitSaved: createNotifyUnitSavedAction({ core }),
      notifyDiscardKeptSources: createNotifyDiscardKeptSourcesAction({ core }),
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

/** Builds on the stored unit, never `context.unit`, which another tab may have outdated. */
function createDiscardUnitChangesActor({
  loadUnitDefinition,
  persistUnitDefinition,
}: Pick<CanvasStateServiceDeps, 'loadUnitDefinition' | 'persistUnitDefinition'>) {
  return fromPromise(
    async ({
      input: { created, newSourceIds },
    }: {
      input: { created: Unit; newSourceIds: readonly string[] };
    }): Promise<CanvasDiscardResult> => {
      const base = await loadUnitDefinition();
      const ownSourceIds = newSourceIds.filter((id) => isOwnCreatedSource(base, created, id));
      const sourceIdsToDelete = new Set(getUnreferencedSourceIds(base, ownSourceIds));
      const storedSourceIds = new Set(getUnitSources(base).map(({ id }) => id));
      const keptSourceIds = newSourceIds.filter(
        (id) => storedSourceIds.has(id) && !sourceIdsToDelete.has(id)
      );
      let stored = base;
      if (sourceIdsToDelete.size > 0) {
        try {
          stored = await persistUnitDefinition(
            withUnitSources(
              base,
              getUnitSources(base).filter(({ id }) => !sourceIdsToDelete.has(id))
            )
          );
        } catch (error) {
          throw new CanvasDiscardError(!isKibanaErrorResponse(error), { cause: error });
        }
      }
      return { unit: stored, keptSourceIds };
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
  return () => {
    core.notifications.toasts.addSuccess({
      title: i18n.translate('xpack.streams.streamDetailCanvas.mapSavedSuccessTitle', {
        defaultMessage: 'Map saved',
      }),
    });
  };
}

/** New sources that Discard kept, from its answer or, after a lost answer, from the reload. */
const getDiscardKeptSources = (
  context: CanvasState,
  event: CanvasUrlEvent
): { unit: Unit; sourceIds: string[] } | undefined => {
  if (event.type === 'xstate.done.actor.discardUnitChanges') {
    return { unit: event.output.unit, sourceIds: event.output.keptSourceIds };
  }
  if (event.type !== 'xstate.done.actor.loadUnitDefinition' || !context.discardUnconfirmed) {
    return undefined;
  }
  // Sources the reload no longer has were deleted. Unconfirmed ones stay listed for the next Discard.
  const unconfirmed = new Set(getUnconfirmedNewSourceIds(context, event.output));
  const loaded = new Set(getUnitSources(event.output).map(({ id }) => id));
  return {
    unit: event.output,
    sourceIds: (context.newSourceIds ?? []).filter((id) => loaded.has(id) && !unconfirmed.has(id)),
  };
};

function createNotifyDiscardKeptSourcesAction({ core }: Pick<CanvasStateServiceDeps, 'core'>) {
  return ({ context, event }: ActionArgs<CanvasState, CanvasUrlEvent, CanvasUrlEvent>) => {
    const keptSources = getDiscardKeptSources(context, event);
    if (!keptSources) {
      return;
    }
    const kept = new Set(keptSources.sourceIds);
    const names = getUnitSources(keptSources.unit)
      .filter(({ id }) => kept.has(id))
      .map(({ id, name }) => name?.trim() || id);
    if (names.length === 0) {
      return;
    }
    core.notifications.toasts.addWarning({
      title: i18n.translate('xpack.streams.streamDetailCanvas.discardKeptSourcesTitle', {
        defaultMessage:
          '{count, plural, one {Discard kept a new source} other {Discard kept # new sources}}',
        values: { count: names.length },
      }),
      text: i18n.translate('xpack.streams.streamDetailCanvas.discardKeptSourcesText', {
        defaultMessage:
          'Discard kept {names}. It did not revoke any API keys for {count, plural, one {this source} other {these sources}}.',
        values: { count: names.length, names: names.join(', ') },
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

function createNotifyDiscardUnconfirmedAction({ core }: Pick<CanvasStateServiceDeps, 'core'>) {
  return () => {
    core.notifications.toasts.addWarning({
      title: i18n.translate('xpack.streams.streamDetailCanvas.discardUnconfirmedTitle', {
        defaultMessage: "Couldn't confirm that the changes were discarded. The map was reloaded.",
      }),
    });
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
