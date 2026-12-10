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

/**
 * How long a component keeps waiting for its first activity after a save, at most. A component
 * stops waiting earlier, as soon as it shows activity.
 */
export const AWAITING_ACTIVITY_PERIOD_MS = 10 * 60 * 1000;

/**
 * The components that are waiting for their first activity, and the time of the save that started
 * the wait, in ms. Processing keys are the node ids of processing slots.
 */
export type AwaitingActivity = Record<ComponentWithActivityKind, Record<string, number>>;

export const NO_AWAITING_ACTIVITY: AwaitingActivity = {
  source: {},
  destination: {},
  processing: {},
};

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
 * A destination with no source has no data coming, so it never waits. This matches what the
 * destination node uses to decide whether to request its stats.
 */
export const getNewlyFedDestinationIds = (previous: Unit, saved: Unit): string[] => {
  const fedBefore = getFedDestinationIds(previous);
  const fedNow = getFedDestinationIds(saved);

  return getUnitDestinations(saved)
    .map(({ id }) => id)
    .filter((id) => fedNow.has(id) && !fedBefore.has(id));
};

/** The components that a save started waiting: what it added, and the destinations it newly fed. */
export const getComponentsAwaitingActivity = (previous: Unit, saved: Unit): ComponentIds => ({
  ...getAddedComponents(previous, saved),
  destination: getNewlyFedDestinationIds(previous, saved),
});

const stampAll = (ids: readonly string[], now: number): Record<string, number> =>
  Object.fromEntries(ids.map((id) => [id, now]));

const dropExpired = (saveTimes: Record<string, number>, now: number): Record<string, number> =>
  Object.fromEntries(
    Object.entries(saveTimes).filter(([, savedAt]) => now - savedAt < AWAITING_ACTIVITY_PERIOD_MS)
  );

/** Adds what a save started waiting, stamped with `now`, and drops the waits that have ended. */
export const recordAwaitingActivity = (
  current: AwaitingActivity | undefined,
  started: ComponentIds,
  now: number
): AwaitingActivity => {
  const { source, destination, processing } = current ?? NO_AWAITING_ACTIVITY;

  return {
    source: { ...dropExpired(source, now), ...stampAll(started.source, now) },
    destination: { ...dropExpired(destination, now), ...stampAll(started.destination, now) },
    processing: { ...dropExpired(processing, now), ...stampAll(started.processing, now) },
  };
};

/**
 * Ends the wait of every destination that `saved` leaves with no source, because no data is coming
 * to it. Returns the same record when no waiting destination is unfed.
 */
export const endUnfedDestinationWaits = (
  current: AwaitingActivity,
  saved: Unit
): AwaitingActivity => {
  const fed = getFedDestinationIds(saved);
  const waiting = Object.entries(current.destination);
  const stillFed = waiting.filter(([id]) => fed.has(id));

  if (stillFed.length === waiting.length) {
    return current;
  }

  return { ...current, destination: Object.fromEntries(stillFed) };
};

/** Ends the wait of a component that showed activity. Returns the same record if it was not waiting. */
export const clearAwaitingActivity = (
  current: AwaitingActivity | undefined,
  kind: ComponentWithActivityKind,
  id: string
): AwaitingActivity | undefined => {
  if (!current || !(id in current[kind])) {
    return current;
  }
  const { [id]: _ended, ...rest } = current[kind];

  return { ...current, [kind]: rest };
};

/** The time until the wait of a component ends, or 0 when it has, or when it is not waiting. */
export const getAwaitingActivityRemainingMs = (since: number | undefined, now: number): number =>
  since === undefined ? 0 : Math.max(0, since + AWAITING_ACTIVITY_PERIOD_MS - now);
