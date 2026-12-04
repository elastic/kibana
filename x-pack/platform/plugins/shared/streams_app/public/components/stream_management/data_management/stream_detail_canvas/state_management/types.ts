/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IKbnUrlStateStorage } from '@kbn/kibana-utils-browser';
import type { CoreStart } from '@kbn/core/public';
import type { XYPosition } from '@xyflow/react';
import type { StreamsUnit } from '@kbn/streams-schema';
import type { Unit, UnitRepository } from '../../../../../services/unit_repository';
import type { ProcessingNodeRef, UnitLine } from '../../../../../services/unit_graph';
import type { RoutingSignalEdits } from '../../../../../services/unit_changes';
import type {
  ProcessingDiagnostic,
  RoutingDiagnostic,
} from '../../../../../services/unit_diagnostics';
import type {
  ProcessingFlyoutActorRef,
  ProcessingSaveRequest,
  ProcessingStepPosition,
} from '../../../../stream_processing_flyout/state_management/processing_flyout_machine';
import type {
  RoutingFlyoutActorRef,
  RoutingFlyoutTarget,
  RoutingSaveRequest,
} from '../../../../stream_routing_flyout/state_management/routing_flyout_machine';
import type {
  DestinationsActorRef,
  DestinationsTimeDeps,
} from '../../../../streams_layout/destinations/state_machines/destinations_state_machine';
import type { SourcesActorRef } from '../../../../streams_layout/sources/state_machines/sources_state_machine';
import type { SourceApiKeyGenerationDeps } from '../../../../streams_layout/sources/source_api_keys';
import type { SourceEnvironmentLoader } from '../../../../streams_layout/sources/source_environment';

/** What each Undo step stores besides the graph. */
export interface CanvasEditSnapshot {
  unit: Unit;
  nodePositions: Record<string, XYPosition>;
  routingSignalEdits?: RoutingSignalEdits;
}

export interface CanvasCreateHistoryHandlers {
  record: () => void;
  /** Clear the stack after a successful persist so undo cannot restore revoked keys. */
  reset: () => void;
  /** Apply a change saved outside the Undo stack, such as a new source, to every step. */
  rebase: (update: (snapshot: CanvasEditSnapshot) => CanvasEditSnapshot) => void;
}

export interface CanvasCreateHistoryRef {
  current: CanvasCreateHistoryHandlers;
}

export interface CanvasStateServiceDeps extends DestinationsTimeDeps {
  core: CoreStart;
  urlStateStorageContainer: IKbnUrlStateStorage;
  apiKeyGenerationDeps: SourceApiKeyGenerationDeps;
  loadSourceEnvironment?: SourceEnvironmentLoader;
  loadUnitDefinition: UnitRepository['load'];
  persistUnitDefinition: UnitRepository['persist'];
  validateUnitDefinition?: (input: UnitValidationInput) => Promise<void>;
}

export interface UnitValidationInput {
  unit: Unit;
}

export type CanvasFlyoutKind = 'destination' | 'index';

export interface CanvasUrlInput {
  flyoutName: string | null;
  flyoutKind: CanvasFlyoutKind | null;
  flyoutTab: string | null;
  query: string | null;
}

export const defaultCanvasUrlState: CanvasUrlInput = {
  flyoutName: null,
  flyoutKind: null,
  flyoutTab: null,
  query: null,
};

export interface CanvasProcessingFlyout {
  slot: ProcessingNodeRef;
  ref: ProcessingFlyoutActorRef;
  /** Set when `slot` is the pipeline a shared source line moves onto when the processing saves. */
  line?: UnitLine;
}

/** A destination key sent in a PUT whose outcome is unknown, kept so a retry can send it again. */
export interface HeldDestinationKey {
  id: string;
  encoded: string;
  /** Client time when the mint was requested, never later than the server's `created_at`. */
  mintedAt: number;
}

export interface DestinationKeyRef {
  destinationId: string;
  apiKeyId: string;
}

export interface CanvasSaveResult {
  unit: Unit;
  /** Replaced keys whose delete failed. */
  undeletedDestinationKeys: DestinationKeyRef[];
}

export interface CanvasDiscardResult extends CanvasSaveResult {
  /** Sources created on the Map that are still stored because Discard could not delete them. */
  keptSourceIds: string[];
}

export interface CanvasRoutingFlyout {
  /** A new routing node on a line, or an existing routing node. */
  target: RoutingFlyoutTarget;
  /** Unset when the target cannot be configured. */
  ref?: RoutingFlyoutActorRef;
}

export interface CanvasState {
  urlState: CanvasUrlInput;
  unit: Unit;
  nextUnit: Unit;
  draftDestinations: Record<string, { secrets?: StreamsUnit.Secrets; apiKeyPatterns?: string[] }>;
  /** The source create being saved on top of `unit`. */
  sourceSave?: { unit: Unit; sourceIds: string[] };
  routingFlyout?: CanvasRoutingFlyout;
  flyoutStagedUnit?: Unit;
  processingFlyout?: CanvasProcessingFlyout;
  nodePositions: Record<string, XYPosition>;
  /** Diagnostics of the last failed save that point at routing nodes of `nextUnit`. */
  routingDiagnostics?: RoutingDiagnostic[];
  processingDiagnostics?: ProcessingDiagnostic[];
  heldDestinationKeys?: Record<string, HeldDestinationKey>;
  /** Held keys a retry replaced. Deleted once a save succeeds, as a saved destination may use one until then. */
  supersededDestinationKeys?: DestinationKeyRef[];
  /** Ids that were on the Map since the last save or load, see `getReservedIds`. */
  reservedIds?: readonly string[];
  /** A Save failed without a Kibana response. A source create would PUT the older saved unit over it. */
  saveOutcomeUnknown?: boolean;
  /** Sources created on the Map since the last load or save. Stored, but shown as unsaved. */
  newSourceIds?: readonly string[];
  /** Signal edits applied in the routing flyout since the last load or save, see `diffUnits`. */
  routingSignalEdits?: RoutingSignalEdits;
  /** The last Discard failed with a clear error, so nothing was discarded. */
  discardError?: Error;
  /** A Discard PUT got no answer. The reload keeps the new sources that may still be stored. */
  discardUnconfirmed?: boolean;
  sourcesRef: SourcesActorRef;
  destinationsRef: DestinationsActorRef;
  error?: Error;
}

export type CanvasUrlEvent =
  | { type: 'url.init'; urlState: CanvasUrlInput }
  | { type: 'url.sync'; replace?: boolean }
  | {
      type: 'unit.changed';
      unitDefinition: Unit;
      sourceIds: string[];
      intent: 'create' | 'delete';
    }
  | {
      type: 'unit.changed';
      unitDefinition: Unit;
      destinationIds: string[];
      intent: 'create' | 'delete';
      secrets?: StreamsUnit.Secrets;
      draftApiKeyPatterns?: string[];
    }
  | { type: 'unit.stage'; unitDefinition: Unit }
  /** Undo or Redo puts back a unit with the routing signal edits recorded next to it. */
  | { type: 'unit.restore'; unitDefinition: Unit; routingSignalEdits?: RoutingSignalEdits }
  | { type: 'unit.save' }
  | { type: 'unit.discard' }
  | { type: 'unit.reload' }
  /** The review check found the unit invalid: mark the nodes its diagnostics point at. */
  | { type: 'unit.check.invalid'; diagnostics: StreamsUnit.Diagnostic[] }
  | { type: 'nodes.positions.change'; positions: Record<string, XYPosition> }
  | { type: 'nodes.positions.restore'; positions: Record<string, XYPosition> }
  | { type: 'xstate.done.actor.loadUnitDefinition'; output: Unit }
  | { type: 'xstate.error.actor.loadUnitDefinition'; error: unknown }
  | { type: 'xstate.done.actor.validateUnitDefinition'; output: void }
  | { type: 'xstate.error.actor.validateUnitDefinition'; error: unknown }
  | { type: 'xstate.done.actor.persistUnitDefinition'; output: CanvasSaveResult }
  | { type: 'xstate.error.actor.persistUnitDefinition'; error: unknown }
  | { type: 'xstate.done.actor.persistSourceCreate'; output: Unit }
  | { type: 'xstate.error.actor.persistSourceCreate'; error: unknown }
  | { type: 'xstate.done.actor.discardUnitChanges'; output: CanvasDiscardResult }
  | { type: 'xstate.error.actor.discardUnitChanges'; error: unknown }
  | { type: 'flyout.open'; flyoutName: string; flyoutKind?: CanvasFlyoutKind }
  | { type: 'flyout.tab'; flyoutTab: string }
  | { type: 'flyout.close' }
  | { type: 'search.change'; query: string }
  | { type: 'routing.open'; target: RoutingFlyoutTarget; readOnly?: boolean }
  | { type: 'routing.close' }
  | RoutingSaveRequest
  | {
      type: 'processing.open';
      slot: ProcessingNodeRef;
      /** Starts creating a processor at this end of the slot's list. */
      position?: ProcessingStepPosition;
    }
  | { type: 'processing.open'; line: UnitLine }
  | { type: 'processing.close' }
  | ProcessingSaveRequest;
