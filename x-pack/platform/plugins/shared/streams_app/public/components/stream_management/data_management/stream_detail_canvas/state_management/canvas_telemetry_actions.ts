/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionArgs } from 'xstate';
import { diffUnits } from '../../../../../services/unit_changes';
import { isKibanaErrorResponse } from '../../../../../services/unit_repository';
import { readDiagnostics } from '../../../../../services/unit_diagnostics';
import { isDelegatingRoute } from '../../../../../services/unit_pipeline';
import { getUnitProblems } from '../../../../../services/unit_problems';
import { safeTrack } from '../../../../../telemetry/safe_track';
import { trackCreatedComponents } from '../../../../streams_layout/track_created_components';
import {
  toChangedNodeTypes,
  toClientProblemCodes,
  toDiagnosticCodes,
  toProcessorTypes,
} from '../../../../../telemetry/unit_value_sets';
import type { CanvasState, CanvasStateServiceDeps, CanvasUrlEvent } from './types';

type CanvasActionArgs = ActionArgs<CanvasState, CanvasUrlEvent, CanvasUrlEvent>;
type TelemetryDeps = Pick<CanvasStateServiceDeps, 'telemetryClient'>;

// Diff before the machine replaces the saved unit.
const getChangedNodeTypes = ({ context }: CanvasActionArgs): string[] =>
  toChangedNodeTypes(
    diffUnits(context.unit, context.nextUnit, { routingSignalEdits: context.routingSignalEdits })
  );

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const getErrorDiagnosticCodes = (error: unknown): string[] =>
  readDiagnostics(error).flatMap((diagnostic) =>
    isRecord(diagnostic) && diagnostic.severity === 'error'
      ? [typeof diagnostic.code === 'string' ? diagnostic.code : '']
      : []
  );

export const createTrackRoutingNodeAddedAction =
  ({ telemetryClient }: TelemetryDeps) =>
  ({ event }: CanvasActionArgs): void =>
    safeTrack(() => {
      if (event.type !== 'routing.save' || event.target.kind !== 'line') {
        return;
      }
      const destinations = new Set(
        event.rules.flatMap((rule) => (isDelegatingRoute(rule) ? [] : rule.destinations))
      );
      telemetryClient.trackRoutingNodeAdded({
        condition_count: event.rules.filter(({ when }) => when).length,
        destination_count: destinations.size,
      });
    });

export const createTrackProcessingStepAddedAction =
  ({ telemetryClient }: TelemetryDeps) =>
  ({ event }: CanvasActionArgs): void =>
    safeTrack(() => {
      if (event.type !== 'processing.save') {
        return;
      }
      const added = event.processors.filter(({ id }) => id === undefined);
      if (added.length === 0) {
        return;
      }
      telemetryClient.trackProcessingStepAdded({
        processor_types: toProcessorTypes(added.map(({ type }) => type)),
        processor_count: event.processors.length,
      });
    });

export const createTrackSaveAttemptedAction =
  ({ telemetryClient }: TelemetryDeps) =>
  (args: CanvasActionArgs): void =>
    safeTrack(() =>
      telemetryClient.trackConfigSaveAttempted({
        surface: 'canvas',
        changed_node_types: getChangedNodeTypes(args),
      })
    );

export const createTrackUnitSavedAction =
  ({ telemetryClient }: TelemetryDeps) =>
  (args: CanvasActionArgs): void => {
    safeTrack(() =>
      telemetryClient.trackConfigSaved({
        surface: 'canvas',
        changed_node_types: getChangedNodeTypes(args),
      })
    );
    safeTrack(() => {
      const { context, event } = args;
      if (event.type === 'xstate.done.actor.persistUnitDefinition') {
        trackCreatedComponents(telemetryClient, context.unit, event.output.unit);
      }
    });
  };

export const createTrackSaveFailedAction =
  ({ telemetryClient }: TelemetryDeps) =>
  ({ context, event }: CanvasActionArgs): void =>
    safeTrack(() => {
      if (event.type === 'xstate.error.actor.persistUnitDefinition') {
        const codes = getErrorDiagnosticCodes(event.error);
        telemetryClient.trackConfigSaveFailed({
          // The server validates the unit too, and answers with error diagnostics.
          stage: codes.length > 0 ? 'validate' : 'persist',
          error_codes:
            codes.length > 0
              ? toDiagnosticCodes(codes)
              : [isKibanaErrorResponse(event.error) ? 'request_failed' : 'no_response'],
          error_count: Math.max(codes.length, 1),
          surface: 'canvas',
        });
      } else if (event.type === 'xstate.error.actor.validateUnitDefinition') {
        const problems = getUnitProblems(context.nextUnit);
        telemetryClient.trackConfigSaveFailed({
          stage: 'validate',
          error_codes: problems.length > 0 ? toClientProblemCodes(problems) : ['other'],
          error_count: Math.max(problems.length, 1),
          surface: 'canvas',
        });
      }
    });

export const createTrackUnitDiscardedAction =
  ({ telemetryClient }: TelemetryDeps) =>
  (args: CanvasActionArgs): void =>
    safeTrack(() =>
      telemetryClient.trackConfigDiscarded({
        surface: 'canvas',
        changed_node_types: getChangedNodeTypes(args),
      })
    );
