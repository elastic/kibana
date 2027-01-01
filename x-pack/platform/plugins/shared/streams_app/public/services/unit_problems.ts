/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import {
  DISCARD_DESTINATION_ID,
  MAX_STREAMS_UNIT_DESTINATIONS,
  getDiscardState,
} from '@kbn/streams-schema';
import type { Unit } from './unit_repository';
import {
  UNCONNECTED_PIPELINE_REASON,
  getUnconnectedPipelines,
  getUnfedDestinations,
  getUnreachableScopes,
} from './unit_connections';

export interface UnitProblem {
  message: string;
}

const hasDuplicates = (ids: readonly string[]): boolean => new Set(ids).size !== ids.length;

/** Why the unit has no usable Discard destination. The server refuses to save such a unit. */
export const getDiscardProblem = ({ unit }: Unit): UnitProblem | undefined => {
  switch (getDiscardState(unit)) {
    case 'conflict':
      return {
        message: i18n.translate('xpack.streams.streamDetailCanvas.discardIdConflictErrorMessage', {
          defaultMessage:
            'The ID {id} is reserved for the built-in Discard destination. In the YAML configuration, give the component that uses it another ID.',
          values: { id: DISCARD_DESTINATION_ID },
        }),
      };
    case 'dangling':
      return {
        message: i18n.translate('xpack.streams.streamDetailCanvas.discardUndeclaredErrorMessage', {
          defaultMessage:
            'A pipeline sends records to {id}, but the built-in Discard destination is not declared. In the YAML configuration, declare it in destinations or remove the reference.',
          values: { id: DISCARD_DESTINATION_ID },
        }),
      };
    case 'full':
      return {
        message: i18n.translate('xpack.streams.streamDetailCanvas.discardNoRoomErrorMessage', {
          defaultMessage:
            'The Map can have up to {max, number} destinations, including the built-in Discard destination. Delete a destination to make room for it.',
          values: { max: MAX_STREAMS_UNIT_DESTINATIONS },
        }),
      };
    case 'missing':
    case 'present':
    case 'malformed':
      return undefined;
  }
};

/** What the client can tell is wrong with a unit before it is saved, in the order Save reports it. */
export const getUnitProblems = (unit: Unit): UnitProblem[] => {
  const problems: UnitProblem[] = [];
  if (hasDuplicates((unit.unit.sources ?? []).map(({ id }) => id))) {
    problems.push({
      message: i18n.translate('xpack.streams.streamDetailCanvas.duplicateSourceIdsErrorMessage', {
        defaultMessage: 'Source IDs must be unique.',
      }),
    });
  }
  if (hasDuplicates((unit.unit.destinations ?? []).map(({ id }) => id))) {
    problems.push({
      message: i18n.translate(
        'xpack.streams.streamDetailCanvas.duplicateDestinationIdsErrorMessage',
        { defaultMessage: 'Destination IDs must be unique.' }
      ),
    });
  }
  const discardProblem = getDiscardProblem(unit);
  if (discardProblem) {
    problems.push(discardProblem);
  }
  const unconnected = getUnconnectedPipelines(unit);
  if (unconnected.some(({ reason }) => reason === UNCONNECTED_PIPELINE_REASON.noDestination)) {
    problems.push({
      message: i18n.translate(
        'xpack.streams.streamDetailCanvas.unconnectedProcessingErrorMessage',
        {
          defaultMessage:
            'Connect each processing node to a destination before saving. To remove a processing node, delete all of its processors.',
        }
      ),
    });
  }
  if (unconnected.some(({ reason }) => reason === UNCONNECTED_PIPELINE_REASON.noSource)) {
    problems.push({
      message: i18n.translate(
        'xpack.streams.streamDetailCanvas.unreachableProcessingErrorMessage',
        {
          defaultMessage:
            'Connect a source or a routing rule to each processing and routing node before saving. To remove a processing node, delete all of its processors.',
        }
      ),
    });
  }
  if (unconnected.some(({ reason }) => reason === UNCONNECTED_PIPELINE_REASON.noRuleTarget)) {
    problems.push({
      message: i18n.translate('xpack.streams.streamDetailCanvas.unconnectedRuleErrorMessage', {
        defaultMessage:
          'Connect each routing rule to a destination or a pipeline before saving, or remove the rule.',
      }),
    });
  }
  const [unreachable] = getUnreachableScopes(unit);
  if (unreachable) {
    problems.push({
      message: i18n.translate('xpack.streams.streamDetailCanvas.unreachableScopeErrorMessage', {
        defaultMessage:
          'A routing rule of {pipelineId} only handles {signals}, but no source connected to it sends {signals}. Connect such a source before saving, or remove the rule.',
        values: { pipelineId: unreachable.pipeline.id, signals: unreachable.telemetry.join(', ') },
      }),
    });
  }
  const [unfed] = getUnfedDestinations(unit);
  if (unfed) {
    problems.push({
      message: i18n.translate('xpack.streams.streamDetailCanvas.unfedDestinationErrorMessage', {
        defaultMessage:
          '{pipelineId} forwards none of the signals {destinationId} accepts. Connect a source that sends them before saving, or unhook {destinationId}.',
        values: { pipelineId: unfed.pipeline.id, destinationId: unfed.destinationId },
      }),
    });
  }
  return problems;
};
