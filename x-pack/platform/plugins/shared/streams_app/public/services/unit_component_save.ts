/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual, omit } from 'lodash';
import { findSourceLinePipelineId } from './unit_connections';
import { PROCESSING_SLOT_KIND, routeTargets } from './unit_graph';
import type { ProcessingNodeRef, UnitLine } from './unit_graph';
import {
  PIPELINE_ENTRY,
  delegatingRules,
  readEntryIds,
  readRouteAt,
  readRoutes,
  removeOrphanedProcessors,
  replaceUnit,
} from './unit_pipeline';
import type { UnitPipeline, UnitSignal } from './unit_pipeline';
import { getProcessingSlotTelemetry } from './unit_processing';
import type { Unit } from './unit_repository';

export const applyDestinationCreate = (base: Unit, staged: Unit, ids: readonly string[]): Unit => {
  const selected = new Set(ids);
  const destinations = new Map(
    base.unit.destinations.map((destination) => [destination.id, destination])
  );
  for (const destination of staged.unit.destinations) {
    if (selected.has(destination.id)) {
      destinations.set(destination.id, destination);
    }
  }
  return replaceUnit(base, { destinations: [...destinations.values()] });
};

export const PROCESSING_TRANSPLANT_FAILURE = {
  unsavedSlot: 'unsaved_slot',
  sharedProcessor: 'shared_processor',
} as const;
export type ProcessingTransplantFailure =
  (typeof PROCESSING_TRANSPLANT_FAILURE)[keyof typeof PROCESSING_TRANSPLANT_FAILURE];
export type ProcessingTransplantResult =
  | { ok: true; unit: Unit }
  | { ok: false; reason: ProcessingTransplantFailure };

const findPipeline = (unit: Unit, id: string) =>
  unit.unit.pipelines.find((pipeline) => pipeline.id === id);

const includesSignal = (telemetry: readonly UnitSignal[] | undefined, signal: UnitSignal) =>
  telemetry?.includes(signal) ?? true;

const incomingRules = (unit: Unit, pipelineId: string, signal: UnitSignal) =>
  delegatingRules(unit.unit.pipelines, pipelineId).flatMap(({ pipeline, ruleIndex }) => {
    const feed = readRouteAt(pipeline.config, ruleIndex);
    if (
      !feed ||
      !pipeline.supported_telemetry.includes(signal) ||
      !includesSignal(feed.entryTelemetry, signal) ||
      !includesSignal(feed.route.telemetry, signal)
    ) {
      return [];
    }
    // The feed receives records that match none of the earlier move predicates.
    const precedingMoves = new Set(
      readRoutes(pipeline.config)
        .slice(0, ruleIndex)
        .flatMap((prior, index) => {
          if (prior.action === 'copy' || routeTargets(prior).length === 0) return [];
          const entryTelemetry = readRouteAt(pipeline.config, index)?.entryTelemetry;
          return includesSignal(entryTelemetry, signal) && includesSignal(prior.telemetry, signal)
            ? [JSON.stringify([prior.context, prior.when])]
            : [];
        })
    );
    return [
      {
        parentId: pipeline.id,
        sources: pipeline.config.filter(({ name }) => name === PIPELINE_ENTRY.sources),
        route: omit(feed.route, ['pipelines', 'telemetry']),
        precedingMoves,
      },
    ];
  });

const hasSameIncomingRouting = (
  saved: Unit,
  staged: Unit,
  pipelineId: string,
  signal: UnitSignal,
  visited = new Set<string>()
): boolean => {
  if (saved.unit.pipelines === staged.unit.pipelines || visited.has(pipelineId)) {
    return true;
  }
  visited.add(pipelineId);
  const incoming = incomingRules(saved, pipelineId, signal);
  return (
    isEqual(incoming, incomingRules(staged, pipelineId, signal)) &&
    incoming.every(({ parentId }) =>
      hasSameIncomingRouting(saved, staged, parentId, signal, visited)
    )
  );
};

export const isProcessingSlotSaved = (
  persisted: Unit,
  staged: Unit,
  { slot, line }: { slot: ProcessingNodeRef; line?: UnitLine }
): boolean => {
  if (line && findPipeline(persisted, slot.pipelineId)) {
    return false;
  }
  const id = line
    ? findSourceLinePipelineId(staged, line.sourceId, line.destinationId)
    : slot.pipelineId;
  const owner = id === undefined ? undefined : findPipeline(staged, id);
  if (!owner || !isEqual(owner, findPipeline(persisted, owner.id))) {
    return false;
  }
  const telemetry = line ? owner.supported_telemetry : getProcessingSlotTelemetry(staged, slot);
  return telemetry.every((signal) => hasSameIncomingRouting(persisted, staged, owner.id, signal));
};

const byId = <T extends { id: string }>(components: readonly T[]) =>
  new Map(components.map((component) => [component.id, component]));

const processorIds = ({ config }: UnitPipeline): string[] => [
  ...readEntryIds(config, PIPELINE_ENTRY.processors),
  ...readRoutes(config).flatMap((route) => route.processors ?? []),
];

/** Includes processors whose saved owner has been removed from the map. */
export const getProcessorIdsOnUnsavedPipelines = (
  saved: Unit,
  staged: Unit
): ReadonlySet<string> => {
  const previous = byId(saved.unit.pipelines);
  const current = byId(staged.unit.pipelines);
  return new Set(
    [...previous.values(), ...current.values()].flatMap((pipeline) => {
      const { id, config, supported_telemetry: telemetry } = pipeline;
      const ids = processorIds(pipeline);
      if (ids.length === 0) return [];
      if (!isEqual(previous.get(id), current.get(id))) return ids;

      const changedSignals = telemetry.filter(
        (signal) => !hasSameIncomingRouting(saved, staged, id, signal)
      );
      if (changedSignals.length === 0) return [];
      return [
        ...readEntryIds(config, PIPELINE_ENTRY.processors),
        ...readRoutes(config).flatMap(({ processors }, routeIndex) => {
          if (!processors?.length) return [];
          const slotTelemetry = getProcessingSlotTelemetry(staged, {
            kind: PROCESSING_SLOT_KIND.route,
            pipelineId: id,
            routeIndex,
          });
          return changedSignals.some((signal) => slotTelemetry.includes(signal)) ? processors : [];
        }),
      ];
    })
  );
};

export const transplantProcessingDraft = ({
  persisted,
  staged,
  drafted,
}: {
  persisted: Unit;
  staged: Unit;
  drafted: Unit;
}): ProcessingTransplantResult => {
  const savedPipelines = byId(persisted.unit.pipelines);
  const stagedPipelines = byId(staged.unit.pipelines);
  const draftedPipelines = byId(drafted.unit.pipelines);
  const savedProcessors = byId(persisted.unit.processors ?? []);
  const stagedProcessors = byId(staged.unit.processors ?? []);
  const draftedProcessors = byId(drafted.unit.processors ?? []);
  const rejected = { ok: false, reason: PROCESSING_TRANSPLANT_FAILURE.unsavedSlot } as const;
  const candidates = new Set(
    [...stagedProcessors.keys()].filter((id) => !draftedProcessors.has(id))
  );
  const pipelines = new Map(savedPipelines);
  for (const id of new Set([...stagedPipelines.keys(), ...draftedPipelines.keys()])) {
    const before = stagedPipelines.get(id);
    const after = draftedPipelines.get(id);
    if (isEqual(before, after)) continue;
    if (!isEqual(before, savedPipelines.get(id))) return rejected;
    if (before) processorIds(before).forEach((processorId) => candidates.add(processorId));
    if (after) {
      pipelines.set(id, after);
    } else {
      pipelines.delete(id);
    }
  }

  const edited = new Set<string>();
  for (const [id, after] of draftedProcessors) {
    const before = stagedProcessors.get(id);
    if (isEqual(before, after)) continue;
    if (!isEqual(before, savedProcessors.get(id))) return rejected;
    if (before) edited.add(id);
    savedProcessors.set(id, after);
  }
  if (edited.size > 0) {
    const blocked = getProcessorIdsOnUnsavedPipelines(persisted, staged);
    if ([...edited].some((id) => blocked.has(id))) {
      return { ok: false, reason: PROCESSING_TRANSPLANT_FAILURE.sharedProcessor };
    }
  }
  const unit = replaceUnit(persisted, {
    pipelines: [...pipelines.values()],
    ...(savedProcessors.size || persisted.unit.processors
      ? { processors: [...savedProcessors.values()] }
      : {}),
  });
  return { ok: true, unit: removeOrphanedProcessors(unit, candidates) };
};
