/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UnitPreviewNode } from '@kbn/streams-plugin/common';
import type { PreviewDiagnostic } from '../unit_preview_client/preview_failure';
import { toPublishedUnit } from '../unit_connections';
import { isSameCondition, readPipelineLocation, readProcessorIndex } from '../unit_diagnostics';
import {
  PROCESSING_SLOT_KIND,
  getSlotProcessorIds,
  routeTargets,
  type ProcessingNodeRef,
} from '../unit_graph';
import {
  PIPELINE_ENTRY,
  readRoutes,
  type PipelineConfig,
  type RouteRule,
  type UnitSignal,
} from '../unit_pipeline';
import { getProcessingSlotTelemetry } from '../unit_processing';
import type { Unit } from '../unit_repository';

/** What a preview call is about: the unit as save sends it, and the node in that unit. */
export interface PreviewRequestTarget {
  /** The published form of the staged unit. Its `unit` is the `unit` of the request. */
  unit: Unit;
  node: UnitPreviewNode;
}

/** A rule with the telemetry selector of the `routes` entry it sits in. */
interface ScopedRoute {
  route: RouteRule;
  entryTelemetry?: readonly UnitSignal[];
}

/** The pipeline's rules across all of its `routes` entries, in declaration order. */
const readScopedRoutes = (config: PipelineConfig): ScopedRoute[] =>
  config.flatMap((entry) =>
    entry.name === PIPELINE_ENTRY.routes
      ? entry.value.map((route) => ({ route, entryTelemetry: entry.telemetry }))
      : []
  );

/**
 * Whether `sent` is what publishing makes of the staged selector: it is kept or narrowed, and
 * never added, removed or widened.
 */
const isNarrowedFrom = (
  staged: readonly UnitSignal[] | undefined,
  sent: readonly UnitSignal[] | undefined
): boolean =>
  staged === undefined || sent === undefined
    ? staged === sent
    : sent.every((signal) => staged.includes(signal));

/**
 * Whether `sent` is what publishing makes of the staged rule: it keeps the condition and the
 * action, can only lose targets, and can only narrow the telemetry of the rule and of its entry.
 * A rule that lost all of its targets, or whose telemetry does not reach the pipeline, is not
 * sent, so two rules that differ only by their telemetry are told apart by it.
 */
const isSentFormOf = (staged: ScopedRoute, sent: ScopedRoute): boolean => {
  if (
    !isSameCondition(staged.route, sent.route) ||
    !isNarrowedFrom(staged.route.telemetry, sent.route.telemetry) ||
    !isNarrowedFrom(staged.entryTelemetry, sent.entryTelemetry)
  ) {
    return false;
  }
  const stagedTargets = routeTargets(staged.route);
  return routeTargets(sent.route).every((target) =>
    stagedTargets.some(({ kind, id }) => kind === target.kind && id === target.id)
  );
};

/**
 * The position in the sent pipeline of the staged rule at `routeIndex`, or `undefined` when the
 * rule is not sent. Publishing drops rules and never reorders them, so the sent rules are matched
 * to the staged ones in order, by condition, action and telemetry. It is the inverse of what
 * `getRoutingDiagnostics` does for a rejected save.
 */
const findSentRouteIndex = (
  stagedRoutes: readonly ScopedRoute[],
  sentRoutes: readonly ScopedRoute[],
  routeIndex: number
): number | undefined => {
  let sentIndex = 0;
  for (let stagedIndex = 0; stagedIndex < stagedRoutes.length; stagedIndex++) {
    const sent = sentRoutes[sentIndex];
    const isSent = sent !== undefined && isSentFormOf(stagedRoutes[stagedIndex], sent);
    if (stagedIndex === routeIndex) {
      return isSent ? sentIndex : undefined;
    }
    if (isSent) {
      sentIndex++;
    }
  }
  return undefined;
};

/**
 * The unit and the node to preview for a processing slot of the staged unit. The unit is sent as
 * save sends it, so the node is addressed in that unit: `node.route` is the position of the route
 * among the routes that are sent, which differs from the staged `routeIndex` when an earlier rule
 * has no target yet. `undefined` when the node is not in the sent unit, because its pipeline or
 * its rule is not connected: such a node cannot be previewed.
 *
 * If routes get stable ids (streams-spec#388), this is the one place that maps a slot to a node.
 */
export const toPreviewRequestTarget = (
  stagedUnit: Unit,
  slot: ProcessingNodeRef
): PreviewRequestTarget | undefined => {
  const unit = toPublishedUnit(stagedUnit);
  const sentPipeline = unit.unit.pipelines.find(({ id }) => id === slot.pipelineId);
  if (!sentPipeline) {
    return undefined;
  }
  if (slot.kind === PROCESSING_SLOT_KIND.pipeline) {
    return { unit, node: { pipeline: slot.pipelineId } };
  }
  const stagedPipeline = stagedUnit.unit.pipelines.find(({ id }) => id === slot.pipelineId);
  const route = stagedPipeline
    ? findSentRouteIndex(
        readScopedRoutes(stagedPipeline.config),
        readScopedRoutes(sentPipeline.config),
        slot.routeIndex
      )
    : undefined;
  return route === undefined ? undefined : { unit, node: { pipeline: slot.pipelineId, route } };
};

/** The node of a target as a slot of the sent unit. */
const toSentSlot = ({ node }: PreviewRequestTarget): ProcessingNodeRef =>
  node.route === undefined
    ? { kind: PROCESSING_SLOT_KIND.pipeline, pipelineId: node.pipeline }
    : { kind: PROCESSING_SLOT_KIND.route, pipelineId: node.pipeline, routeIndex: node.route };

/**
 * The signals the node carries in the sent unit. The staged node can list more, since a routing
 * pipeline keeps every signal until it is published, and the preview refuses a signal the node
 * does not carry.
 */
export const getPreviewNodeSignals = (target: PreviewRequestTarget): UnitSignal[] =>
  getProcessingSlotTelemetry(target.unit, toSentSlot(target));

/** The ids of the node's processors in the sent unit. */
export const getPreviewNodeProcessorIds = (target: PreviewRequestTarget): string[] =>
  getSlotProcessorIds(target.unit, toSentSlot(target));

export interface LocatedDiagnostics {
  /** About the node that is open: one of its processors, or its pipeline or route. */
  inNode: PreviewDiagnostic[];
  /** About the rest of the draft, or about nothing that can be told. */
  elsewhere: PreviewDiagnostic[];
}

const isInNode = (
  { path, message }: PreviewDiagnostic,
  { unit, node }: PreviewRequestTarget,
  processorIds: ReadonlySet<string>
): boolean => {
  const processorIndex = readProcessorIndex(path, message);
  if (processorIndex !== undefined) {
    const processor = unit.unit.processors?.[processorIndex];
    return processor !== undefined && processorIds.has(processor.id);
  }
  const location = readPipelineLocation(path, message);
  const pipeline = location ? unit.unit.pipelines[location.pipelineIndex] : undefined;
  if (!location || pipeline?.id !== node.pipeline) {
    return false;
  }
  const { entryIndex, routeIndex } = location;
  if (entryIndex === undefined || routeIndex === undefined) {
    // On the pipeline, or on one of its entries. The entries of a pipeline's routing are about
    // its routing node, except for the node of a route, which is part of that routing.
    const entry = entryIndex === undefined ? undefined : pipeline.config[entryIndex];
    return node.route === undefined ? entry?.name !== PIPELINE_ENTRY.routes : false;
  }
  if (node.route === undefined) {
    return false;
  }
  // `node.route` counts across all of the pipeline's `routes` entries, in declaration order.
  const earlierRoutes = readRoutes(pipeline.config.slice(0, entryIndex)).length;
  return (
    pipeline.config[entryIndex]?.name === PIPELINE_ENTRY.routes &&
    earlierRoutes + routeIndex === node.route
  );
};

/**
 * Splits the diagnostics of a draft that does not compile into those about the open node and
 * those about the rest of the draft. They point into the unit as sent, so they are read against
 * the target's unit, with the same location rules as the diagnostics of a rejected save.
 */
export const locateDiagnostics = (
  diagnostics: readonly PreviewDiagnostic[],
  target: PreviewRequestTarget
): LocatedDiagnostics => {
  const processorIds = new Set(getPreviewNodeProcessorIds(target));
  const located: LocatedDiagnostics = { inNode: [], elsewhere: [] };
  for (const diagnostic of diagnostics) {
    (isInNode(diagnostic, target, processorIds) ? located.inNode : located.elsewhere).push(
      diagnostic
    );
  }
  return located;
};
