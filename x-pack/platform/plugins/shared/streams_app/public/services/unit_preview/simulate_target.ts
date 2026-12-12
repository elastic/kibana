/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  isUnitPreviewRecordWithinDepth,
  type UnitPreviewRecord,
  type UnitPreviewSimulateRequest,
} from '@kbn/streams-plugin/common';
import { isEqual } from 'lodash';
import { SLOT_POSITION, type ProcessingNodeRef, type SlotPosition } from '../unit_graph';
import { applyProcessingDraft, type DraftProcessor } from '../unit_processing';
import type { Unit } from '../unit_repository';
import type { FlattenableSignal } from './flatten_otlp';
import {
  getPreviewNodeProcessorIds,
  toPreviewRequestTarget,
  type PreviewRequestTarget,
} from './preview_node';

// What a `simulate` call is about. The draft that is simulated is not the one that is sampled:
// it is the unit with the list of processors written into the node, which is the only place
// where a new processor gets its id. So the steps of the answer are matched to the processors of
// the list by position, through the ids that writing them gave.

/**
 * A processor to simulate, with the key its results are asked for by. The key is whatever the
 * caller tells its processors apart by; a processor without an id has nothing else.
 */
export interface KeyedProcessor {
  key: string;
  processor: DraftProcessor;
}

/** The key of a processor that only exists in the editor, in a list `mergeEditorDraft` made. */
export const EDITOR_DRAFT_KEY = 'editor-draft';

/**
 * The list with the processor that is open in the editor in its place: instead of the one that
 * is edited, or where a new one will be created. It is what committing the editor would make of
 * the list, which is not changed.
 */
export const mergeEditorDraft = (
  processors: readonly KeyedProcessor[],
  {
    editingKey,
    createPosition,
    draft,
  }: { editingKey?: string; createPosition: SlotPosition; draft: DraftProcessor }
): KeyedProcessor[] => {
  if (processors.some(({ key }) => key === editingKey)) {
    return processors.map(({ key, processor }) =>
      key === editingKey ? { key, processor: { ...draft, id: processor.id } } : { key, processor }
    );
  }
  const created: KeyedProcessor = { key: EDITOR_DRAFT_KEY, processor: draft };
  return createPosition === SLOT_POSITION.start
    ? [created, ...processors]
    : [...processors, created];
};

/** The unit with the processors in the node, as save would send it, and the node in it. */
export interface SimulateTarget extends PreviewRequestTarget {
  /** The id each processor of the list has in that unit, in the order of the list. */
  processorIds: string[];
  /** The ids of the processors the node runs in that unit: one step each, in order. */
  stepIds: string[];
}

/**
 * The unit and the node to simulate a list of processors in. `undefined` when there is nothing
 * to ask for: the list is empty, or the node is not in the unit as sent. The processors of a
 * node that cannot be edited are not written: they are simulated as the unit has them.
 */
export const toSimulateTarget = (
  previewUnit: Unit,
  slot: ProcessingNodeRef,
  processors: readonly DraftProcessor[],
  reservedIds?: ReadonlySet<string>
): SimulateTarget | undefined => {
  if (processors.length === 0) {
    return undefined;
  }
  const drafted = applyProcessingDraft(previewUnit, slot, processors, reservedIds);
  const target = toPreviewRequestTarget(drafted.ok ? drafted.unit : previewUnit, slot);
  if (!target) {
    return undefined;
  }
  const processorIds = drafted.ok
    ? drafted.processorIds
    : processors.flatMap(({ id }) => (id === undefined ? [] : [id]));
  if (processorIds.length !== processors.length) {
    return undefined;
  }
  return { ...target, processorIds, stepIds: getPreviewNodeProcessorIds(target) };
};

/**
 * The step of the node that runs the processor at `index` of the list, or `undefined` when the
 * unit as sent does not run it.
 */
export const toStepIndex = (
  { processorIds, stepIds }: Pick<SimulateTarget, 'processorIds' | 'stepIds'>,
  index: number
): number | undefined => {
  const id = processorIds[index];
  if (id === undefined) {
    return undefined;
  }
  if (stepIds[index] === id) {
    return index;
  }
  const step = stepIds.indexOf(id);
  return step === -1 ? undefined : step;
};

/**
 * The records to post back: the sampled ones as they came, without those the route would refuse
 * the whole request for because they nest too deep. The same array when none is left out.
 */
export const toSimulateRecords = (
  sampled: UnitPreviewRecord[]
): { records: UnitPreviewRecord[]; leftOut: number } => {
  const records = sampled.filter(isUnitPreviewRecordWithinDepth);
  return records.length === sampled.length
    ? { records: sampled, leftOut: 0 }
    : { records, leftOut: sampled.length - records.length };
};

/** What there is to simulate: a list of processors in a node, on the sampled records of a signal. */
export interface SimulateInput {
  /** The staged unit the node is in. The processors are written into a copy of it. */
  unit: Unit;
  slot: ProcessingNodeRef;
  /** Ids a new processor must not take, as when the list is applied to the map. */
  reservedIds?: ReadonlySet<string>;
  signal: FlattenableSignal;
  /** The records of the signal as `sample` returned them. */
  sampled: UnitPreviewRecord[];
  processors: readonly KeyedProcessor[];
  /** The key of the processor whose output is asked for, instead of the output of the last one. */
  outputAtKey?: string;
}

/** One `simulate` call, with what its answer is read against. */
export interface SimulateRequest {
  target: SimulateTarget;
  signal: FlattenableSignal;
  sampled: UnitPreviewRecord[];
  /** The records that are sent. */
  records: UnitPreviewRecord[];
  /** How many sampled records are not sent, because they nest too deep. */
  leftOut: number;
  /** The keys of the processors, in the order of the list. */
  keys: string[];
  /** The step whose output is asked for. `undefined` asks for the output of the last step. */
  outputAtStep?: number;
}

/** The call for an input, or `undefined` when there is nothing to ask for. */
export const toSimulateRequest = ({
  unit,
  slot,
  reservedIds,
  signal,
  sampled,
  processors,
  outputAtKey,
}: SimulateInput): SimulateRequest | undefined => {
  const target = toSimulateTarget(
    unit,
    slot,
    processors.map(({ processor }) => processor),
    reservedIds
  );
  const { records, leftOut } = toSimulateRecords(sampled);
  if (!target || records.length === 0) {
    return undefined;
  }
  const keys = processors.map(({ key }) => key);
  const outputAtIndex = outputAtKey === undefined ? -1 : keys.indexOf(outputAtKey);
  const selectedStep = outputAtIndex === -1 ? undefined : toStepIndex(target, outputAtIndex);
  // The output of the last step is what the service returns when it is asked for no step, so
  // selecting the last processor asks for nothing new.
  const outputAtStep = selectedStep === target.stepIds.length - 1 ? undefined : selectedStep;
  return {
    target,
    signal,
    sampled,
    records,
    leftOut,
    keys,
    ...(outputAtStep === undefined ? {} : { outputAtStep }),
  };
};

/**
 * Whether two calls ask for the same thing: the same draft, node, signal and step, for the same
 * sampled records. The keys are not part of it, since they do not reach the service.
 */
export const isSameSimulateRequest = (left: SimulateRequest, right: SimulateRequest): boolean =>
  left.sampled === right.sampled &&
  left.signal === right.signal &&
  left.outputAtStep === right.outputAtStep &&
  isEqual(left.target.node, right.target.node) &&
  isEqual(left.target.unit.unit, right.target.unit.unit);

/** The body of the call. The records go as they came. */
export const toSimulateRequestBody = ({
  target,
  signal,
  records,
  outputAtStep,
}: SimulateRequest): UnitPreviewSimulateRequest => ({
  unit: target.unit.unit,
  node: target.node,
  signal,
  records,
  ...(outputAtStep === undefined ? {} : { output_at: { step: outputAtStep } }),
});

/** The step that runs the processor with `key`, or `undefined` when the call does not run it. */
export const toStepOfKey = ({ target, keys }: SimulateRequest, key: string): number | undefined => {
  const index = keys.indexOf(key);
  return index === -1 ? undefined : toStepIndex(target, index);
};
