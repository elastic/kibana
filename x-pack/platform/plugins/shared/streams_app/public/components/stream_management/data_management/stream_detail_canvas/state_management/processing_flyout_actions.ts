/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { isEqual } from 'lodash';
import type { AnyActorRef } from 'xstate';
import type {
  ProcessingFlyoutInput,
  ProcessingSaveRequest,
} from '../../../../stream_processing_flyout/state_management/processing_flyout_machine';
import {
  PROCESSING_DRAFT_FAILURE,
  applyProcessingDraft,
  getProcessingNodeProcessors,
  getProcessingSlotTelemetry,
  type ProcessingDraftResult,
} from '../../../../../services/unit_processing';
import {
  PROCESSING_SLOT_KIND,
  isProcessingSlotEditable,
  type UnitLine,
} from '../../../../../services/unit_graph';
import { usedComponentIds } from '../../../../../services/unit_pipeline';
import { isolateSourceLine } from '../../../../../services/unit_connections';
import type { Unit } from '../../../../../services/unit_repository';
import { isSameUnit } from '../../../../../services/unit_component_save';
import type { CanvasState, CanvasUrlEvent } from './types';

export const PROCESSING_FLYOUT_ID = 'processingFlyout';

interface CanvasActionArgs {
  context: CanvasState;
  event: CanvasUrlEvent;
}

type ProcessingOpenEvent = Extract<CanvasUrlEvent, { type: 'processing.open' }>;

export interface ProcessingFlyoutOpening {
  input: ProcessingFlyoutInput;
  line?: UnitLine;
}

/** Previews isolation of a shared line. The line moves when processing is applied. */
export const getProcessingFlyoutOpening = (
  unit: Unit,
  event: ProcessingOpenEvent,
  parentRef: AnyActorRef,
  reservedIds?: ReadonlySet<string>
): ProcessingFlyoutOpening | undefined => {
  if (!('line' in event)) {
    const { slot, position } = event;
    return {
      input: {
        slot,
        telemetry: getProcessingSlotTelemetry(unit, slot),
        processors: getProcessingNodeProcessors(unit, slot),
        editable: isProcessingSlotEditable(unit, slot),
        initialCreate: position ? { position } : undefined,
        parentRef,
      },
    };
  }
  const { line } = event;
  const isolated = isolateSourceLine(unit, line.sourceId, line.destinationId, reservedIds);
  if (!isolated) {
    return undefined;
  }
  const slot = { kind: PROCESSING_SLOT_KIND.pipeline, pipelineId: isolated.pipelineId };
  return {
    line,
    input: {
      slot,
      telemetry: getProcessingSlotTelemetry(isolated.unit, slot),
      processors: getProcessingNodeProcessors(isolated.unit, slot),
      editable: isProcessingSlotEditable(isolated.unit, slot),
      parentRef,
    },
  };
};

const draftProcessing = (
  context: CanvasState,
  { slot, processors }: ProcessingSaveRequest
): ProcessingDraftResult => {
  const { processingFlyout, unit, nextUnit } = context;
  if (!processingFlyout || !isEqual(processingFlyout.slot, slot)) {
    return { ok: false, reason: PROCESSING_DRAFT_FAILURE.missingSlot };
  }
  const { line } = processingFlyout;
  const reservedIds = usedComponentIds(unit);
  if (!line) {
    return applyProcessingDraft(nextUnit, slot, processors, reservedIds);
  }
  const isolated = isolateSourceLine(nextUnit, line.sourceId, line.destinationId, reservedIds);
  if (
    !isolated ||
    slot.kind !== PROCESSING_SLOT_KIND.pipeline ||
    slot.pipelineId !== isolated.pipelineId
  ) {
    return { ok: false, reason: PROCESSING_DRAFT_FAILURE.missingSlot };
  }
  return processors.length === 0
    ? { ok: true, unit: nextUnit, processorIds: [] }
    : applyProcessingDraft(isolated.unit, slot, processors, reservedIds);
};

/** The guard and the action of one `processing.save` transition receive the same event. */
const draftsBySaveEvent = new WeakMap<ProcessingSaveRequest, ProcessingDraftResult>();

const getProcessingDraft = (
  context: CanvasState,
  event: ProcessingSaveRequest
): ProcessingDraftResult => {
  const cached = draftsBySaveEvent.get(event);
  if (cached) {
    return cached;
  }
  const result = draftProcessing(context, event);
  draftsBySaveEvent.set(event, result);
  return result;
};

export const canApplyProcessingDraft = ({ context, event }: CanvasActionArgs): boolean =>
  event.type === 'processing.save' && getProcessingDraft(context, event).ok;

export const processingDraftChangesUnit = ({ context, event }: CanvasActionArgs): boolean => {
  if (event.type !== 'processing.save') {
    return false;
  }
  const draft = getProcessingDraft(context, event);
  return draft.ok && !isEqual(draft.unit, context.nextUnit);
};

export const getProcessingStageUpdate = ({
  context,
  event,
}: CanvasActionArgs): Partial<CanvasState> => {
  if (event.type !== 'processing.save') {
    return {};
  }
  const draft = getProcessingDraft(context, event);
  if (!draft.ok) {
    return {};
  }
  return {
    nextUnit: isSameUnit(draft.unit, context.unit) ? context.unit : draft.unit,
    processingDiagnostics: context.processingDiagnostics?.filter(({ processorId }) => {
      const previous = context.nextUnit.unit.processors?.find(({ id }) => id === processorId);
      const next = draft.unit.unit.processors?.find(({ id }) => id === processorId);
      return next !== undefined && isEqual(previous, next);
    }),
    error: undefined,
  };
};

export const notifyProcessingSaved = ({ context }: CanvasActionArgs): void => {
  context.processingFlyout?.ref.send({ type: 'save.succeeded' });
};

export const rejectMissingSlotProcessingSave = ({ context }: CanvasActionArgs): void => {
  context.processingFlyout?.ref.send({
    type: 'save.failed',
    message: i18n.translate('xpack.streams.streamDetailCanvas.processingSlotMissingMessage', {
      defaultMessage:
        'This processing no longer exists in the configuration. Close the flyout and try again.',
    }),
    diagnostics: [],
  });
};

export const rejectBusyProcessingSave = ({ context }: CanvasActionArgs): void => {
  context.processingFlyout?.ref.send({
    type: 'save.failed',
    message: i18n.translate('xpack.streams.streamDetailCanvas.processingSaveBusyMessage', {
      defaultMessage: 'The configuration is still loading or saving. Try again in a moment.',
    }),
    diagnostics: [],
  });
};
