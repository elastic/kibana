/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual, omit } from 'lodash';
import type { Unit } from './unit_repository';
import {
  PROCESSING_SLOT_KIND,
  getSlotProcessorIds,
  isProcessingSlotEditable,
  type ProcessingNodeRef,
} from './unit_graph';
import {
  PIPELINE_ENTRY,
  allocateComponentId,
  intersectSignals,
  mapRouteAt,
  pipelineForwards,
  readEntryIds,
  readRouteAt,
  readRoutes,
  pruneUnit,
  replaceUnit,
  usedComponentIds,
  type PipelineConfigEntry,
  type RouteRule,
  type UnitPipeline,
  type UnitSignal,
} from './unit_pipeline';

type UnitConfiguration = Unit['unit'];
export type UnitProcessor = NonNullable<UnitConfiguration['processors']>[number];
export type UnitConfigEntry = NonNullable<UnitProcessor['config']>[number];

/** A processor as staged in the flyout; `id` is unset until it is written to the unit. */
export interface DraftProcessor {
  id?: string;
  type: string;
  name?: string;
  description?: string;
  supported_telemetry: UnitSignal[];
  config: UnitConfigEntry[];
}

export const toDraftProcessor = ({
  id,
  type,
  name,
  description,
  supported_telemetry,
  config,
}: UnitProcessor): DraftProcessor => ({
  id,
  type,
  ...(name ? { name } : {}),
  ...(description ? { description } : {}),
  supported_telemetry: [...supported_telemetry],
  config: [...(config ?? [])],
});

export const PROCESSING_DRAFT_FAILURE = {
  missingSlot: 'missing_slot',
} as const;
export type ProcessingDraftFailure =
  (typeof PROCESSING_DRAFT_FAILURE)[keyof typeof PROCESSING_DRAFT_FAILURE];

export type ProcessingDraftResult =
  | { ok: true; unit: Unit; processorIds: string[] }
  | { ok: false; reason: ProcessingDraftFailure };

const findPipeline = (unit: Unit, pipelineId: string): UnitPipeline | undefined =>
  unit.unit.pipelines.find((pipeline) => pipeline.id === pipelineId);

/** Signals the processors of a slot run on. */
export const getProcessingSlotTelemetry = (unit: Unit, ref: ProcessingNodeRef): UnitSignal[] => {
  const pipeline = findPipeline(unit, ref.pipelineId);
  if (!pipeline) {
    return [];
  }
  if (ref.kind === PROCESSING_SLOT_KIND.pipeline) {
    return [...pipeline.supported_telemetry];
  }
  const found = readRouteAt(pipeline.config, ref.routeIndex);
  if (!found) {
    return [];
  }
  return intersectSignals(
    intersectSignals(pipeline.supported_telemetry, found.entryTelemetry),
    found.route.telemetry
  );
};

/** Processor components a slot applies, in order. Ids without a component are skipped. */
export const getProcessingNodeProcessors = (
  unit: Unit,
  ref: ProcessingNodeRef
): UnitProcessor[] => {
  const pipeline = findPipeline(unit, ref.pipelineId);
  if (!pipeline) {
    return [];
  }
  const byId = new Map((unit.unit.processors ?? []).map((processor) => [processor.id, processor]));
  return getSlotProcessorIds(unit, ref).flatMap((id) => {
    const processor = byId.get(id);
    return processor ? [processor] : [];
  });
};

/** Ids of a slot's processors that other slots also apply, so editing one changes those slots too. */
export const getSharedProcessorIds = (unit: Unit, ref: ProcessingNodeRef): Set<string> => {
  const pipeline = findPipeline(unit, ref.pipelineId);
  if (!pipeline) {
    return new Set();
  }
  const own = new Set(getSlotProcessorIds(unit, ref));
  const isOwnSlot = (pipelineId: string, routeIndex?: number) =>
    pipelineId === ref.pipelineId &&
    (ref.kind === PROCESSING_SLOT_KIND.pipeline
      ? routeIndex === undefined
      : routeIndex === ref.routeIndex);
  const elsewhere = unit.unit.pipelines.flatMap(({ id, config }) => [
    ...(isOwnSlot(id) ? [] : readEntryIds(config, PIPELINE_ENTRY.processors)),
    ...readRoutes(config).flatMap((route, routeIndex) =>
      isOwnSlot(id, routeIndex) ? [] : (route.processors ?? [])
    ),
  ]);
  return new Set(elsewhere.filter((id) => own.has(id)));
};

/**
 * Whether a slot of the staged graph is the same slot in the saved unit. Stats describe the saved
 * unit by position, so a route that unsaved edits moved to another position would show the stats
 * of the route that is saved there. Routes have no ids, so a route is what it matches and where it
 * sends records. Its processors are left out, because those are read from the saved unit.
 * A pipeline slot has no position, so it is always the same slot.
 */
export const isSlotSaved = (saved: Unit, staged: Unit, ref: ProcessingNodeRef): boolean => {
  if (ref.kind === PROCESSING_SLOT_KIND.pipeline) {
    return true;
  }
  const routeIn = (unit: Unit) => {
    const pipeline = findPipeline(unit, ref.pipelineId);
    return pipeline ? readRouteAt(pipeline.config, ref.routeIndex)?.route : undefined;
  };
  const savedRoute = routeIn(saved);
  const stagedRoute = routeIn(staged);
  return (
    savedRoute !== undefined &&
    stagedRoute !== undefined &&
    isEqual(omit(savedRoute, 'processors'), omit(stagedRoute, 'processors'))
  );
};

const updatePipeline = (
  unit: Unit,
  pipelineId: string,
  update: (pipeline: UnitPipeline) => UnitPipeline
): Unit =>
  replaceUnit(unit, {
    pipelines: unit.unit.pipelines.map((pipeline) =>
      pipeline.id === pipelineId ? update(pipeline) : pipeline
    ),
  });

const upsertProcessors = (
  unit: Unit,
  processors: readonly DraftProcessor[],
  reservedIds?: ReadonlySet<string>
): { unit: Unit; ids: string[] } => {
  const taken = new Set([...usedComponentIds(unit), ...(reservedIds ?? [])]);
  const existing = unit.unit.processors ?? [];
  const existingById = new Map(existing.map((processor) => [processor.id, processor]));
  const written = processors.map((draft): UnitProcessor => {
    const { id, type, name, description, supported_telemetry, config } = draft;
    const original = id === undefined ? undefined : existingById.get(id);
    if (original && isEqual(toDraftProcessor(original), draft)) {
      return original;
    }
    return {
      id: id ?? allocateComponentId(type, taken),
      type,
      ...(name ? { name } : {}),
      ...(description ? { description } : {}),
      supported_telemetry: [...supported_telemetry],
      ...(config.length > 0 ? { config } : {}),
    };
  });
  const writtenById = new Map(written.map((processor) => [processor.id, processor]));
  const kept = existing.map((processor) => writtenById.get(processor.id) ?? processor);
  const added = written.filter(({ id }) => !existingById.has(id));
  return {
    unit:
      unit.unit.processors === undefined && added.length === 0
        ? unit
        : replaceUnit(unit, { processors: [...kept, ...added] }),
    ids: written.map(({ id }) => id),
  };
};

/** Replaces the pipeline's unscoped `processors` entry, keeping it ahead of routes and destinations. */
const setPipelineProcessors = (pipeline: UnitPipeline, ids: readonly string[]): UnitPipeline => {
  const isDefaultProcessors = (entry: PipelineConfigEntry) =>
    entry.name === PIPELINE_ENTRY.processors && entry.telemetry === undefined;
  const others = pipeline.config.filter((entry) => !isDefaultProcessors(entry));
  if (ids.length === 0) {
    return { ...pipeline, config: others };
  }
  const entry: PipelineConfigEntry = { name: PIPELINE_ENTRY.processors, value: [...ids] };
  const firstOther = others.findIndex(({ name }) => name !== PIPELINE_ENTRY.sources);
  const insertAt = firstOther === -1 ? others.length : firstOther;
  return {
    ...pipeline,
    config: [...others.slice(0, insertAt), entry, ...others.slice(insertAt)],
  };
};

const withRouteProcessors = (route: RouteRule, ids: readonly string[]): RouteRule => {
  const next: RouteRule = { ...route, processors: [...ids] };
  if (ids.length === 0) {
    delete next.processors;
  }
  return next;
};

/** Emptying an unconnected processing node removes it: a pipeline with nothing to run or forward is invalid. */
const dropIdlePipeline = (unit: Unit, pipelineId: string): Unit => {
  const pipeline = findPipeline(unit, pipelineId);
  if (
    !pipeline ||
    readEntryIds(pipeline.config, PIPELINE_ENTRY.processors).length > 0 ||
    pipelineForwards(pipeline.config)
  ) {
    return unit;
  }
  return replaceUnit(unit, {
    pipelines: unit.unit.pipelines.filter(({ id }) => id !== pipelineId),
  });
};

/**
 * Writes the flyout's processors to one slot. Fails when the slot is gone or
 * cannot be edited, so the caller does not persist a save that changed nothing.
 */
export const applyProcessingDraft = (
  unit: Unit,
  ref: ProcessingNodeRef,
  processors: readonly DraftProcessor[],
  reservedIds?: ReadonlySet<string>
): ProcessingDraftResult => {
  const pipeline = findPipeline(unit, ref.pipelineId);
  if (!pipeline || !isProcessingSlotEditable(unit, ref)) {
    return { ok: false, reason: PROCESSING_DRAFT_FAILURE.missingSlot };
  }
  if (processors.length === 0 && getSlotProcessorIds(unit, ref).length === 0) {
    return { ok: true, unit, processorIds: [] };
  }
  const { unit: withProcessors, ids } = upsertProcessors(unit, processors, reservedIds);
  const next = updatePipeline(withProcessors, ref.pipelineId, (current) =>
    ref.kind === PROCESSING_SLOT_KIND.pipeline
      ? setPipelineProcessors(current, ids)
      : mapRouteAt(current, ref.routeIndex, (route) => withRouteProcessors(route, ids))
  );
  const kept =
    ref.kind === PROCESSING_SLOT_KIND.pipeline ? dropIdlePipeline(next, ref.pipelineId) : next;
  // Also drops route delegations to a removed pipeline and parents left forwarding nowhere.
  return { ok: true, unit: pruneUnit(unit, kept), processorIds: ids };
};
