/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { Unit } from './unit_repository';
import {
  UNCONNECTED_PIPELINE_REASON,
  getUnconnectedPipelines,
  getUnfedDestinations,
  getUnreachableScopes,
} from './unit_connections';

export type UnitProblemCode =
  | 'duplicate_source_ids'
  | 'duplicate_destination_ids'
  | 'processing_without_destination'
  | 'pipeline_without_source'
  | 'rule_without_target'
  | 'unreachable_scope'
  | 'unfed_destination';

export interface UnitProblem {
  code: UnitProblemCode;
  message: string;
}

const hasDuplicates = (ids: readonly string[]): boolean => new Set(ids).size !== ids.length;

/** What the client can tell is wrong with a unit before it is saved, in the order Save reports it. */
export const getUnitProblems = (unit: Unit): UnitProblem[] => {
  const problems: UnitProblem[] = [];
  if (hasDuplicates((unit.unit.sources ?? []).map(({ id }) => id))) {
    problems.push({
      code: 'duplicate_source_ids',
      message: i18n.translate('xpack.streams.streamDetailCanvas.duplicateSourceIdsErrorMessage', {
        defaultMessage: 'Source IDs must be unique.',
      }),
    });
  }
  if (hasDuplicates((unit.unit.destinations ?? []).map(({ id }) => id))) {
    problems.push({
      code: 'duplicate_destination_ids',
      message: i18n.translate(
        'xpack.streams.streamDetailCanvas.duplicateDestinationIdsErrorMessage',
        { defaultMessage: 'Destination IDs must be unique.' }
      ),
    });
  }
  const unconnected = getUnconnectedPipelines(unit);
  if (unconnected.some(({ reason }) => reason === UNCONNECTED_PIPELINE_REASON.noDestination)) {
    problems.push({
      code: 'processing_without_destination',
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
      code: 'pipeline_without_source',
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
      code: 'rule_without_target',
      message: i18n.translate('xpack.streams.streamDetailCanvas.unconnectedRuleErrorMessage', {
        defaultMessage:
          'Connect each routing rule to a destination or a pipeline before saving, or remove the rule.',
      }),
    });
  }
  const [unreachable] = getUnreachableScopes(unit);
  if (unreachable) {
    problems.push({
      code: 'unreachable_scope',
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
      code: 'unfed_destination',
      message: i18n.translate('xpack.streams.streamDetailCanvas.unfedDestinationErrorMessage', {
        defaultMessage:
          '{pipelineId} forwards none of the signals {destinationId} accepts. Connect a source that sends them before saving, or unhook {destinationId}.',
        values: { pipelineId: unfed.pipeline.id, destinationId: unfed.destinationId },
      }),
    });
  }
  return problems;
};
