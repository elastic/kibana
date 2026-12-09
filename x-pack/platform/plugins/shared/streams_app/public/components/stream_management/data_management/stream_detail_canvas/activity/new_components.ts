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
import { getUnitSources } from '../../../../streams_layout/sources/source_models';

export const NEW_COMPONENT_KIND = {
  source: 'source',
  destination: 'destination',
  slot: 'slot',
} as const;

export type NewComponentKind = (typeof NEW_COMPONENT_KIND)[keyof typeof NEW_COMPONENT_KIND];

/** How long a component that a save added counts as new, so that it may still be coming up. */
export const NEW_COMPONENT_PERIOD_MS = 10 * 60 * 1000;

/**
 * The save time of each component that a save added in this session, in ms. `slot` keys are the
 * node ids of processing slots.
 */
export type NewComponents = Record<NewComponentKind, Record<string, number>>;

export const NO_NEW_COMPONENTS: NewComponents = { source: {}, destination: {}, slot: {} };

export interface AddedComponents {
  sourceIds: string[];
  destinationIds: string[];
  slotKeys: string[];
}

/**
 * What a save added to the unit. This is the only place that decides what counts as added, so it
 * can be replaced, for example by the unit changes of the unsaved changes work, with no change to
 * its callers. A slot is added when it has processors in `saved` and had none in `previous`.
 */
export const getAddedComponents = (previous: Unit, saved: Unit): AddedComponents => {
  const previousSourceIds = new Set(getUnitSources(previous).map(({ id }) => id));
  const previousDestinationIds = new Set(getUnitDestinations(previous).map(({ id }) => id));

  return {
    sourceIds: getUnitSources(saved)
      .map(({ id }) => id)
      .filter((id) => !previousSourceIds.has(id)),
    destinationIds: getUnitDestinations(saved)
      .map(({ id }) => id)
      .filter((id) => !previousDestinationIds.has(id)),
    slotKeys: buildUnitGraph(saved)
      .processingNodes.filter(
        ({ ref }) =>
          getSlotProcessorIds(saved, ref).length > 0 &&
          getSlotProcessorIds(previous, ref).length === 0
      )
      .map(({ ref }) => processingNodeId(ref)),
  };
};

const stampAll = (keys: readonly string[], now: number): Record<string, number> =>
  Object.fromEntries(keys.map((key) => [key, now]));

const dropExpired = (saveTimes: Record<string, number>, now: number): Record<string, number> =>
  Object.fromEntries(
    Object.entries(saveTimes).filter(([, savedAt]) => now - savedAt < NEW_COMPONENT_PERIOD_MS)
  );

/** Adds what a save added, stamped with `now`, and drops the entries that are no longer new. */
export const recordNewComponents = (
  current: NewComponents | undefined,
  added: AddedComponents,
  now: number
): NewComponents => {
  const { source, destination, slot } = current ?? NO_NEW_COMPONENTS;

  return {
    source: { ...dropExpired(source, now), ...stampAll(added.sourceIds, now) },
    destination: { ...dropExpired(destination, now), ...stampAll(added.destinationIds, now) },
    slot: { ...dropExpired(slot, now), ...stampAll(added.slotKeys, now) },
  };
};

/** The time until a component stops being new, or 0 when it already has, or is not new. */
export const getNewComponentRemainingMs = (savedAt: number | undefined, now: number): number =>
  savedAt === undefined ? 0 : Math.max(0, savedAt + NEW_COMPONENT_PERIOD_MS - now);
