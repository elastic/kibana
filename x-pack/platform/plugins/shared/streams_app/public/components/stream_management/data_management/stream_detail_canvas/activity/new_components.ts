/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  buildUnitGraph,
  getSlotProcessorIds,
  processingNodeId,
} from '../../../../../services/unit_graph';
import type { Unit } from '../../../../../services/unit_repository';
import { getUnitDestinations } from '../../../../streams_layout/destinations/destination_models';
import {
  connectedDestinations,
  getUnitSources,
} from '../../../../streams_layout/sources/source_models';
import type { ComponentWithActivityKind } from './component_with_activity_kind';

/** How long a component that a save added counts as new, so that it may still be coming up. */
export const NEW_COMPONENT_PERIOD_MS = 10 * 60 * 1000;

/**
 * The save time of each component that a save added in this session, in ms. Processing keys are
 * the node ids of processing slots.
 */
export type NewComponents = Record<ComponentWithActivityKind, Record<string, number>>;

export const NO_NEW_COMPONENTS: NewComponents = { source: {}, destination: {}, processing: {} };

/** The ids of components, by kind. Processing ids are the node ids of processing slots. */
export type ComponentIds = Record<ComponentWithActivityKind, string[]>;

/**
 * What a save added to the unit: its sources, and its processing slots. A slot is added when it
 * has processors in `saved` and had none in `previous`. This is the only place that decides
 * what counts as added, so it can be replaced, for example by the unit changes of the unsaved
 * changes work, with no change to its callers.
 */
export const getAddedComponents = (
  previous: Unit,
  saved: Unit
): Pick<ComponentIds, 'source' | 'processing'> => {
  const previousSourceIds = new Set(getUnitSources(previous).map(({ id }) => id));

  return {
    source: getUnitSources(saved)
      .map(({ id }) => id)
      .filter((id) => !previousSourceIds.has(id)),
    processing: buildUnitGraph(saved)
      .processingNodes.filter(
        ({ ref }) =>
          getSlotProcessorIds(saved, ref).length > 0 &&
          getSlotProcessorIds(previous, ref).length === 0
      )
      .map(({ ref }) => processingNodeId(ref)),
  };
};

const getFedDestinationIds = (unit: Unit): Set<string> =>
  new Set(
    Object.values(connectedDestinations(unit))
      .flat()
      .map(({ id }) => id)
  );

/**
 * The destinations that a save newly connected a source to, whether the save added them or not.
 * Waiting is for data that is about to flow, so a destination with no source is never new. It
 * matches what the destination node uses to decide whether to request its stats.
 */
export const getNewlyFedDestinationIds = (previous: Unit, saved: Unit): string[] => {
  const fedBefore = getFedDestinationIds(previous);
  const fedNow = getFedDestinationIds(saved);

  return getUnitDestinations(saved)
    .map(({ id }) => id)
    .filter((id) => fedNow.has(id) && !fedBefore.has(id));
};

/** The components that a save made new: what it added, and the destinations it newly fed. */
export const getNewComponents = (previous: Unit, saved: Unit): ComponentIds => ({
  ...getAddedComponents(previous, saved),
  destination: getNewlyFedDestinationIds(previous, saved),
});

const stampAll = (ids: readonly string[], now: number): Record<string, number> =>
  Object.fromEntries(ids.map((id) => [id, now]));

const dropExpired = (saveTimes: Record<string, number>, now: number): Record<string, number> =>
  Object.fromEntries(
    Object.entries(saveTimes).filter(([, savedAt]) => now - savedAt < NEW_COMPONENT_PERIOD_MS)
  );

/** Adds what a save made new, stamped with `now`, and drops the entries that are no longer new. */
export const recordNewComponents = (
  current: NewComponents | undefined,
  added: ComponentIds,
  now: number
): NewComponents => {
  const { source, destination, processing } = current ?? NO_NEW_COMPONENTS;

  return {
    source: { ...dropExpired(source, now), ...stampAll(added.source, now) },
    destination: { ...dropExpired(destination, now), ...stampAll(added.destination, now) },
    processing: { ...dropExpired(processing, now), ...stampAll(added.processing, now) },
  };
};

/** The time until a component stops being new, or 0 when it already has, or is not new. */
export const getNewComponentRemainingMs = (savedAt: number | undefined, now: number): number =>
  savedAt === undefined ? 0 : Math.max(0, savedAt + NEW_COMPONENT_PERIOD_MS - now);
