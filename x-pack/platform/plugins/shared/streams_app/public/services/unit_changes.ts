/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import type { Unit } from './unit_repository';
import { isSameUnit } from './unit_component_save';
import {
  GRAPH_ENDPOINT_KIND,
  LINE_TARGET_KIND,
  PROCESSING_SLOT_KIND,
  buildUnitGraph,
  routeTargets,
  type ProcessingNodeRef,
  type UnitGraphEndpoint,
  type UnitLineTarget,
} from './unit_graph';
import {
  PIPELINE_ENTRY,
  readEntryIds,
  type PipelineConfig,
  type RouteRule,
  type UnitPipeline,
  type UnitSignal,
} from './unit_pipeline';
import { withPublishedTelemetry } from './unit_connections';

/** A line end: a source, a destination, or the pipeline of a processing or routing node. */
export type EndpointRef =
  | { kind: 'source'; id: string }
  | { kind: 'destination'; id: string }
  | { kind: 'pipeline'; pipelineId: string };

export type UnitChangeOp = 'added' | 'edited' | 'removed';

export type UnitChange =
  | { kind: 'source'; op: 'added' | 'removed'; id: string; name: string }
  | { kind: 'destination'; op: 'added' | 'removed'; id: string; name: string }
  | { kind: 'connection'; op: 'added' | 'removed'; from: EndpointRef; to: EndpointRef }
  | {
      kind: 'routing';
      op: UnitChangeOp;
      pipelineId: string;
      /** The pipeline's name. Unset when it has none, since the Map never shows its id. */
      name?: string;
      /** Lines of rules with no saved counterpart, and lines to targets the counterpart did not have. */
      newRuleLines: ReadonlyArray<{ ruleIndex: number; target: EndpointRef }>;
    }
  | {
      kind: 'processing';
      op: UnitChangeOp;
      slot: ProcessingNodeRef;
      name?: string;
      /** The saved index of a rule whose processing was removed, since `slot` has the unsaved one. */
      savedRouteIndex?: number;
    }
  | { kind: 'other' };

export interface UnitChangesOptions {
  /** Sources created on the Map since the last load or save. Stored, so only this list tells them apart. */
  newSourceIds: readonly string[];
  /** The signals routing flyout Applies took from or gave each routing node. */
  routingSignalEdits?: RoutingSignalEdits;
}

/** Published signals the routing flyout took from a node and gave it, net over its Applies. */
export interface RoutingSignalEdit {
  removed: readonly UnitSignal[];
  added: readonly UnitSignal[];
}

export type RoutingSignalEdits = Readonly<Record<string, RoutingSignalEdit>>;

interface NamedComponent {
  id: string;
  name?: string;
}

interface ScopedRoute {
  route: RouteRule;
  entryTelemetry?: UnitSignal[];
}

interface Line {
  from: EndpointRef;
  to: EndpointRef;
}

export const toEndpointRef = (endpoint: UnitGraphEndpoint): EndpointRef => {
  switch (endpoint.kind) {
    case GRAPH_ENDPOINT_KIND.source:
      return { kind: 'source', id: endpoint.id };
    case GRAPH_ENDPOINT_KIND.destination:
      return { kind: 'destination', id: endpoint.id };
    case GRAPH_ENDPOINT_KIND.processing:
      return { kind: 'pipeline', pipelineId: endpoint.ref.pipelineId };
    case GRAPH_ENDPOINT_KIND.rule:
      return { kind: 'pipeline', pipelineId: endpoint.rule.pipelineId };
    case GRAPH_ENDPOINT_KIND.routing:
      return { kind: 'pipeline', pipelineId: endpoint.pipelineId };
  }
};

export const endpointRefKey = (ref: EndpointRef): string =>
  ref.kind === 'pipeline' ? `pipeline:${ref.pipelineId}` : `${ref.kind}:${ref.id}`;

const lineKey = ({ from, to }: Line): string => `${endpointRefKey(from)}->${endpointRefKey(to)}`;

/** The unit's lines between different components, one per pair of ends. */
const readLines = (unit: Unit): Map<string, Line> => {
  const lines = new Map<string, Line>();
  for (const { source, target } of buildUnitGraph(unit).edges) {
    const line = { from: toEndpointRef(source), to: toEndpointRef(target) };
    if (endpointRefKey(line.from) !== endpointRefKey(line.to)) {
      lines.set(lineKey(line), line);
    }
  }
  return lines;
};

const byId = <T extends { id: string }>(items: readonly T[] | undefined): Map<string, T> =>
  new Map((items ?? []).map((item) => [item.id, item]));

const nameOf = ({ id, name }: NamedComponent): string => name?.trim() || id;

const pipelineName = (pipeline: UnitPipeline): { name?: string } => {
  const name = pipeline.name?.trim();
  return name ? { name } : {};
};

const readScopedRoutes = (config: PipelineConfig): ScopedRoute[] =>
  config.flatMap((entry) =>
    entry.name === PIPELINE_ENTRY.routes
      ? entry.value.map((route) => ({ route, entryTelemetry: entry.telemetry }))
      : []
  );

const ruleContent = ({ route, entryTelemetry }: ScopedRoute) => {
  const { processors, ...rest } = route;
  return { ...rest, entryTelemetry };
};

/**
 * Matches each unsaved rule to a saved one with the same content. Same processors win, so deleting
 * one of two identical rules keeps the right slot.
 */
const matchRules = (saved: readonly ScopedRoute[], unsaved: readonly ScopedRoute[]) => {
  const used = new Set<number>();
  const matches: Array<number | undefined> = unsaved.map(() => undefined);
  const pass = (sameProcessors: boolean) =>
    unsaved.forEach((rule, index) => {
      if (matches[index] !== undefined) {
        return;
      }
      const content = ruleContent(rule);
      const match = saved.findIndex(
        (candidate, savedIndex) =>
          !used.has(savedIndex) &&
          isEqual(ruleContent(candidate), content) &&
          (!sameProcessors || isEqual(candidate.route.processors, rule.route.processors))
      );
      if (match !== -1) {
        used.add(match);
        matches[index] = match;
      }
    });
  pass(true);
  pass(false);
  return matches;
};

const processorsOf = ({ route }: ScopedRoute): readonly string[] => route.processors ?? [];

const targetsOf = ({ route }: ScopedRoute): UnitLineTarget[] => routeTargets(route);

const toTargetRef = ({ kind, id }: UnitLineTarget): EndpointRef =>
  kind === LINE_TARGET_KIND.destination
    ? { kind: 'destination', id }
    : { kind: 'pipeline', pipelineId: id };

/**
 * Pairs the unmatched rules so an edited rule keeps its processing slot: by identical processors,
 * then by a target only one rule on each side has, then by order.
 */
const pairEditedRules = (
  matches: ReadonlyArray<number | undefined>,
  saved: readonly ScopedRoute[],
  unsaved: readonly ScopedRoute[]
) => {
  const pairs = [...matches];
  const pairUnique = (keyOf: (rule: ScopedRoute) => readonly unknown[]) => {
    const pairedSaved = new Set(pairs);
    const openSaved = saved.map((_, index) => index).filter((index) => !pairedSaved.has(index));
    const openUnsaved = unsaved
      .map((_, index) => index)
      .filter((index) => pairs[index] === undefined);
    for (const index of openUnsaved) {
      const key = keyOf(unsaved[index]);
      if (key.length === 0) {
        continue;
      }
      const sameOnSaved = openSaved.filter((other) => isEqual(keyOf(saved[other]), key));
      const sameOnUnsaved = openUnsaved.filter((other) => isEqual(keyOf(unsaved[other]), key));
      if (sameOnSaved.length === 1 && sameOnUnsaved.length === 1) {
        pairs[index] = sameOnSaved[0];
      }
    }
  };
  pairUnique(processorsOf);
  pairUnique(targetsOf);
  const paired = new Set(pairs);
  const remainingSaved = saved.map((_, index) => index).filter((index) => !paired.has(index));
  return pairs.map((match) => match ?? remainingSaved.shift());
};

/**
 * Pairs rules for their processing. A rule keeps the saved slot whose processors it alone has,
 * so swapping the conditions of two rules does not read as two processing edits.
 */
const pairProcessingSlots = (
  matches: ReadonlyArray<number | undefined>,
  saved: readonly ScopedRoute[],
  unsaved: readonly ScopedRoute[]
) => {
  const pairs = [...matches];
  unsaved.forEach((rule, index) => {
    const ids = processorsOf(rule);
    if (ids.length === 0) {
      return;
    }
    const onSaved = saved.flatMap((other, savedIndex) =>
      isEqual(processorsOf(other), ids) ? [savedIndex] : []
    );
    const onUnsaved = unsaved.filter((other) => isEqual(processorsOf(other), ids));
    if (onSaved.length !== 1 || onUnsaved.length !== 1) {
      return;
    }
    const [savedIndex] = onSaved;
    const previous = pairs.indexOf(savedIndex);
    if (previous !== -1 && previous !== index) {
      pairs[previous] = undefined;
    }
    pairs[index] = savedIndex;
  });
  return pairEditedRules(pairs, saved, unsaved);
};

const publishedSignalsOf = (published: Unit, pipelineId: string): UnitSignal[] =>
  [
    ...(published.unit.pipelines.find(({ id }) => id === pipelineId)?.supported_telemetry ?? []),
  ].sort();

/** The signals Save would publish for the pipeline, sorted. */
export const getPublishedPipelineSignals = (unit: Unit, pipelineId: string): UnitSignal[] =>
  publishedSignalsOf(withPublishedTelemetry(unit), pipelineId);

const without = (signals: readonly UnitSignal[], taken: readonly UnitSignal[]): UnitSignal[] =>
  signals.filter((signal) => !taken.includes(signal));

const getSignalEdit = (
  edits: RoutingSignalEdits | undefined,
  pipelineId: string
): RoutingSignalEdit | undefined =>
  edits && Object.hasOwn(edits, pipelineId) ? edits[pipelineId] : undefined;

/** Adds what a flyout Apply changed in the node's published signals. A signal given back cancels out. */
export const recordRoutingSignalEdit = (
  edits: RoutingSignalEdits | undefined,
  pipelineId: string,
  before: Unit,
  after: Unit
): RoutingSignalEdits | undefined => {
  const publishedBefore = getPublishedPipelineSignals(before, pipelineId);
  const publishedAfter = getPublishedPipelineSignals(after, pipelineId);
  const dropped = without(publishedBefore, publishedAfter);
  const gained = without(publishedAfter, publishedBefore);
  if (dropped.length === 0 && gained.length === 0) {
    return edits;
  }
  const { removed, added } = getSignalEdit(edits, pipelineId) ?? { removed: [], added: [] };
  const edit = {
    removed: [...without(removed, gained), ...without(dropped, added)].sort(),
    added: [...without(added, dropped), ...without(gained, removed)].sort(),
  };
  const others = Object.entries(edits ?? {}).filter(([id]) => id !== pipelineId);
  const next: Array<[string, RoutingSignalEdit]> =
    edit.removed.length > 0 || edit.added.length > 0 ? [...others, [pipelineId, edit]] : others;
  return next.length > 0 ? Object.fromEntries(next) : undefined;
};

/** The unit as if the flyout had not changed the node's signals: removed ones back, added ones out. */
const withoutSignalEdit = (unit: Unit, pipelineId: string, edit: RoutingSignalEdit): Unit => ({
  ...unit,
  unit: {
    ...unit.unit,
    pipelines: unit.unit.pipelines.map((pipeline) =>
      pipeline.id === pipelineId
        ? {
            ...pipeline,
            supported_telemetry: without(
              [...new Set([...pipeline.supported_telemetry, ...edit.removed])],
              edit.added
            ),
          }
        : pipeline
    ),
  },
});

const slotOp = (
  savedIds: readonly string[],
  unsavedIds: readonly string[],
  processorsChanged: (ids: readonly string[]) => boolean
): UnitChangeOp | undefined => {
  if (savedIds.length === 0) {
    return unsavedIds.length > 0 ? 'added' : undefined;
  }
  if (unsavedIds.length === 0) {
    return 'removed';
  }
  return isEqual(savedIds, unsavedIds) && !processorsChanged(unsavedIds) ? undefined : 'edited';
};

/** One row per change the user would name. A routing, processing or removed node covers its lines. */
export const diffUnits = (
  saved: Unit,
  unsaved: Unit,
  { newSourceIds, routingSignalEdits = {} }: UnitChangesOptions
): UnitChange[] => {
  if (saved === unsaved && newSourceIds.length === 0) {
    return [];
  }
  const changes: UnitChange[] = [];

  const savedSources = byId<NamedComponent>(saved.unit.sources);
  const unsavedSources = byId<NamedComponent>(unsaved.unit.sources);
  const newSources = new Set(newSourceIds);
  let published: [Unit, Unit] | undefined;
  const getPublished = (): [Unit, Unit] =>
    (published ??= [withPublishedTelemetry(saved), withPublishedTelemetry(unsaved)]);
  /**
   * A flyout signal edit counts while the node differs from saved and the edit changes what the
   * node publishes under the current lines.
   */
  const hasActiveSignalEdit = (pipelineId: string): boolean => {
    const edit = getSignalEdit(routingSignalEdits, pipelineId);
    if (!edit) {
      return false;
    }
    const [publishedSaved, publishedUnsaved] = getPublished();
    const pipelineIn = ({ unit }: Unit) => unit.pipelines.find(({ id }) => id === pipelineId);
    if (isEqual(pipelineIn(publishedSaved), pipelineIn(publishedUnsaved))) {
      return false;
    }
    return !isEqual(
      getPublishedPipelineSignals(withoutSignalEdit(unsaved, pipelineId, edit), pipelineId),
      publishedSignalsOf(publishedUnsaved, pipelineId)
    );
  };
  const removedNodes = new Set<string>();
  for (const source of unsavedSources.values()) {
    if (!savedSources.has(source.id) || newSources.has(source.id)) {
      changes.push({ kind: 'source', op: 'added', id: source.id, name: nameOf(source) });
    }
  }
  for (const source of savedSources.values()) {
    if (!unsavedSources.has(source.id)) {
      changes.push({ kind: 'source', op: 'removed', id: source.id, name: nameOf(source) });
      removedNodes.add(endpointRefKey({ kind: 'source', id: source.id }));
    }
  }

  const savedDestinations = byId<NamedComponent>(saved.unit.destinations);
  const unsavedDestinations = byId<NamedComponent>(unsaved.unit.destinations);
  for (const destination of unsavedDestinations.values()) {
    if (!savedDestinations.has(destination.id)) {
      changes.push({
        kind: 'destination',
        op: 'added',
        id: destination.id,
        name: nameOf(destination),
      });
    }
  }
  for (const destination of savedDestinations.values()) {
    if (!unsavedDestinations.has(destination.id)) {
      changes.push({
        kind: 'destination',
        op: 'removed',
        id: destination.id,
        name: nameOf(destination),
      });
      removedNodes.add(endpointRefKey({ kind: 'destination', id: destination.id }));
    }
  }

  const savedPipelines = byId(saved.unit.pipelines);
  const unsavedPipelines = byId(unsaved.unit.pipelines);
  const savedProcessors = byId(saved.unit.processors);
  const unsavedProcessors = byId(unsaved.unit.processors);
  const processorsChanged = (ids: readonly string[]): boolean =>
    ids.some((id) => !isEqual(savedProcessors.get(id), unsavedProcessors.get(id)));
  const pipelineIds = [...new Set([...savedPipelines.keys(), ...unsavedPipelines.keys()])];
  /** Pipelines whose node was added or removed. All of their lines go with that row. */
  const foldAll = new Set<string>();
  /** Pipelines whose rules changed. Their outgoing lines go with the routing row. */
  const foldOutgoing = new Set<string>();
  const routingChanges: UnitChange[] = [];
  const processingChanges: UnitChange[] = [];

  for (const pipelineId of pipelineIds) {
    const before = savedPipelines.get(pipelineId);
    const after = unsavedPipelines.get(pipelineId);
    const named = pipelineName((after ?? before) as UnitPipeline);
    const savedRoutes = before ? readScopedRoutes(before.config) : [];
    const unsavedRoutes = after ? readScopedRoutes(after.config) : [];
    const usedRoutesBefore = before?.config.some(({ name }) => name === PIPELINE_ENTRY.routes);
    const usedRoutesAfter = after?.config.some(({ name }) => name === PIPELINE_ENTRY.routes);
    const matches = matchRules(savedRoutes, unsavedRoutes);
    const slotMatches = pairEditedRules(matches, savedRoutes, unsavedRoutes);
    const processingMatches = pairProcessingSlots(matches, savedRoutes, unsavedRoutes);

    if (usedRoutesBefore || usedRoutesAfter) {
      const newRuleIndexes = matches.flatMap((match, index) =>
        match === undefined ? [index] : []
      );
      const op: UnitChangeOp | undefined = !usedRoutesBefore
        ? 'added'
        : !usedRoutesAfter
          ? 'removed'
          : newRuleIndexes.length > 0 ||
              savedRoutes.length !== unsavedRoutes.length ||
              matches.some((match, index) => match !== index) ||
              hasActiveSignalEdit(pipelineId)
            ? 'edited'
            : undefined;
      if (op) {
        const newRuleLines = newRuleIndexes.flatMap((ruleIndex) => {
          const counterpart = slotMatches[ruleIndex];
          const savedTargets = counterpart === undefined ? [] : targetsOf(savedRoutes[counterpart]);
          return targetsOf(unsavedRoutes[ruleIndex])
            .filter((target) => !savedTargets.some((savedTarget) => isEqual(savedTarget, target)))
            .map((target) => ({ ruleIndex, target: toTargetRef(target) }));
        });
        routingChanges.push({ kind: 'routing', op, pipelineId, ...named, newRuleLines });
        (op === 'edited' ? foldOutgoing : foldAll).add(pipelineId);
      }
    }

    const pipelineSlotOp = slotOp(
      before ? readEntryIds(before.config, PIPELINE_ENTRY.processors) : [],
      after ? readEntryIds(after.config, PIPELINE_ENTRY.processors) : [],
      processorsChanged
    );
    if (pipelineSlotOp) {
      processingChanges.push({
        kind: 'processing',
        op: pipelineSlotOp,
        slot: { kind: PROCESSING_SLOT_KIND.pipeline, pipelineId },
        ...named,
      });
      if (pipelineSlotOp !== 'edited') {
        foldAll.add(pipelineId);
      }
    }

    unsavedRoutes.forEach(({ route }, routeIndex) => {
      const match = processingMatches[routeIndex];
      const op = slotOp(
        match === undefined ? [] : (savedRoutes[match].route.processors ?? []),
        route.processors ?? [],
        processorsChanged
      );
      // Processing of a rule that was removed goes with the routing row.
      if (op) {
        processingChanges.push({
          kind: 'processing',
          op,
          slot: { kind: PROCESSING_SLOT_KIND.route, pipelineId, routeIndex },
          ...named,
          ...(op === 'removed' && match !== undefined ? { savedRouteIndex: match } : {}),
        });
        if (op !== 'edited') {
          foldOutgoing.add(pipelineId);
        }
      }
    });
  }
  // A removed pipeline counts once, through its routing or processing row.
  for (const pipelineId of savedPipelines.keys()) {
    if (!unsavedPipelines.has(pipelineId)) {
      removedNodes.add(endpointRefKey({ kind: 'pipeline', pipelineId }));
    }
  }

  const savedLines = readLines(saved);
  const unsavedLines = readLines(unsaved);
  const isIn = (pipelines: ReadonlySet<string>, ref: EndpointRef) =>
    ref.kind === 'pipeline' && pipelines.has(ref.pipelineId);
  const isChangedPipeline = (ref: EndpointRef) => isIn(foldAll, ref);
  /** Lines that an added or removed pipeline now carries (or carried) from `from` to `to`. */
  const bypasses = (lines: Map<string, Line>) => {
    const inputs = new Map<string, Set<string>>();
    const outputs = new Map<string, Set<string>>();
    for (const { from, to } of lines.values()) {
      if (isChangedPipeline(to)) {
        const key = endpointRefKey(to);
        inputs.set(key, (inputs.get(key) ?? new Set()).add(endpointRefKey(from)));
      }
      if (isChangedPipeline(from)) {
        const key = endpointRefKey(from);
        outputs.set(key, (outputs.get(key) ?? new Set()).add(endpointRefKey(to)));
      }
    }
    return ({ from, to }: Line) =>
      [...inputs.entries()].some(
        ([pipeline, ins]) =>
          ins.has(endpointRefKey(from)) && (outputs.get(pipeline)?.has(endpointRefKey(to)) ?? false)
      );
  };
  const carriedNow = bypasses(unsavedLines);
  const carriedBefore = bypasses(savedLines);
  const coveredByNode = (line: Line) =>
    isIn(foldAll, line.from) ||
    isIn(foldAll, line.to) ||
    isIn(foldOutgoing, line.from) ||
    removedNodes.has(endpointRefKey(line.from)) ||
    removedNodes.has(endpointRefKey(line.to));

  const connectionChanges: UnitChange[] = [];
  for (const [key, line] of unsavedLines) {
    if (!savedLines.has(key) && !coveredByNode(line) && !carriedBefore(line)) {
      connectionChanges.push({ kind: 'connection', op: 'added', ...line });
    }
  }
  for (const [key, line] of savedLines) {
    if (!unsavedLines.has(key) && !coveredByNode(line) && !carriedNow(line)) {
      connectionChanges.push({ kind: 'connection', op: 'removed', ...line });
    }
  }

  changes.push(...routingChanges, ...processingChanges, ...connectionChanges);
  if (saved === unsaved) {
    return changes;
  }
  const [publishedSaved, publishedUnsaved] = getPublished();
  if (
    changes.length === 0
      ? !isSameUnit(publishedSaved, publishedUnsaved)
      : hasUnlistedSignalChange(publishedSaved, publishedUnsaved, changes, [
          ...savedLines.values(),
          ...unsavedLines.values(),
        ])
  ) {
    changes.push({ kind: 'other' });
  }
  return changes;
};

/**
 * A pipeline whose published signals changed with no row naming it, its lines or a node on them.
 * Signals set in the routing flyout only live there.
 */
const hasUnlistedSignalChange = (
  publishedSaved: Unit,
  publishedUnsaved: Unit,
  changes: readonly UnitChange[],
  lines: readonly Line[]
): boolean => {
  const listed = new Set<string>();
  const changedNodes = new Set<string>();
  for (const change of changes) {
    switch (change.kind) {
      case 'source':
      case 'destination':
        changedNodes.add(endpointRefKey({ kind: change.kind, id: change.id }));
        break;
      case 'connection':
        [change.from, change.to].forEach((end) => listed.add(endpointRefKey(end)));
        break;
      case 'routing':
        listed.add(endpointRefKey({ kind: 'pipeline', pipelineId: change.pipelineId }));
        break;
      case 'processing':
        listed.add(endpointRefKey({ kind: 'pipeline', pipelineId: change.slot.pipelineId }));
        break;
    }
  }
  for (const { from, to } of lines) {
    if (changedNodes.has(endpointRefKey(from)) || changedNodes.has(endpointRefKey(to))) {
      listed.add(endpointRefKey(from)).add(endpointRefKey(to));
    }
  }
  const savedSignals = new Map(
    publishedSaved.unit.pipelines.map(({ id, supported_telemetry: signals }) => [id, signals])
  );
  return publishedUnsaved.unit.pipelines.some(({ id, supported_telemetry: signals }) => {
    const before = savedSignals.get(id);
    return (
      before !== undefined &&
      !isEqual([...before].sort(), [...signals].sort()) &&
      !listed.has(endpointRefKey({ kind: 'pipeline', pipelineId: id }))
    );
  });
};
