/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual, pick, sortBy } from 'lodash';
import { i18n } from '@kbn/i18n';
import {
  DISCARD_DESTINATION_ID,
  getDiscardState,
  isDiscardDestination,
  referencesDiscard,
  type StreamsUnit,
} from '@kbn/streams-schema';
import { getUnitConnections, toUnitForSave } from './unit_connections';
import {
  PIPELINE_ENTRY,
  delegatedFrom,
  readEntryIds,
  readRoutes,
  type UnitPipeline,
} from './unit_pipeline';
import type { Unit } from './unit_repository';

type UnitDestination = NonNullable<StreamsUnit.Configuration['destinations']>[number];

export const DISCARD_LABEL = i18n.translate('xpack.streams.unitDiscard.label', {
  defaultMessage: 'Discard',
});

/** The name shown for a destination: "Discard" for the built-in, otherwise its name or its id. */
export const getDestinationName = (destination: UnitDestination): string =>
  isDiscardDestination(destination) ? DISCARD_LABEL : destination.name?.trim() || destination.id;

/** Whether the unit declares the built-in Discard destination, and nothing else uses its ID. */
export const hasDiscardDestination = (unit: StreamsUnit.Configuration): boolean =>
  getDiscardState(unit) === 'present';

/** A destination that is a hidden sink: a `nop` that is not the built-in Discard destination. */
export const isHiddenSink = (
  destination: UnitDestination,
  unit: StreamsUnit.Configuration
): boolean =>
  destination.type === 'nop' &&
  !(destination.id === DISCARD_DESTINATION_ID && hasDiscardDestination(unit));

/**
 * Names for every destination of a unit, by ID. Two destinations that would read the same, such as
 * a user destination called "Discard" and the built-in one, get their ID added to tell them apart.
 */
export const getDestinationNames = (unit: StreamsUnit.Configuration): Map<string, string> => {
  const destinations = unit.destinations ?? [];
  const isBuiltIn = hasDiscardDestination(unit);
  const named = destinations.map((destination) => ({
    id: destination.id,
    name:
      isBuiltIn && destination.id === DISCARD_DESTINATION_ID
        ? DISCARD_LABEL
        : destination.name?.trim() || destination.id,
  }));
  const counts = new Map<string, number>();
  for (const { name } of named) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return new Map(
    named.map(({ id, name }) => [
      id,
      (counts.get(name) ?? 0) > 1 && id !== DISCARD_DESTINATION_ID ? `${name} (${id})` : name,
    ])
  );
};

/** Everything that decides what one source's records do, ignoring display text and layout. */
const readSourceFlow = (unit: Unit['unit'], sourceId: string) => {
  const entering = unit.pipelines.filter(({ config }) =>
    readEntryIds(config, PIPELINE_ENTRY.sources).includes(sourceId)
  );
  const pipelineIds = delegatedFrom(
    unit.pipelines,
    entering.map(({ id }) => id)
  );
  const pipelines = sortBy(
    unit.pipelines.filter(({ id }) => pipelineIds.has(id)),
    'id'
  ).map(({ id, supported_telemetry: signals, config }: UnitPipeline) => ({
    id,
    signals,
    config: config.flatMap<UnitPipeline['config'][number]>((entry) => {
      if (entry.name !== PIPELINE_ENTRY.sources) {
        return [entry];
      }
      return entry.value.includes(sourceId) ? [{ ...entry, value: [sourceId] }] : [];
    }),
  }));
  const processorIds = new Set(
    pipelines.flatMap(({ config }) => [
      ...readEntryIds(config, PIPELINE_ENTRY.processors),
      ...readRoutes(config).flatMap((route) => route.processors ?? []),
    ])
  );
  return {
    source: pick(
      unit.sources?.find(({ id }) => id === sourceId),
      ['type', 'supported_telemetry']
    ),
    pipelines,
    processors: sortBy(
      (unit.processors ?? [])
        .filter(({ id }) => processorIds.has(id))
        .map(({ name, ...definition }) => definition),
      'id'
    ),
  };
};

/**
 * The draft's sources whose records may now reach Discard, in draft order. It compares the shape of
 * the wiring and never evaluates a condition.
 */
export const getDiscardImpact = (saved: Unit, draft: Unit): string[] => {
  const draftForSave = toUnitForSave(draft);
  const publishable = draftForSave.unit;
  if (!referencesDiscard(publishable) || getDiscardState(publishable) !== 'present') {
    return [];
  }
  const reaching = new Set(
    getUnitConnections(
      draftForSave,
      new Set((publishable.sources ?? []).map(({ id }) => id)),
      new Set((publishable.destinations ?? []).map(({ id }) => id))
    )
      .filter(({ destinationId }) => destinationId === DISCARD_DESTINATION_ID)
      .map(({ sourceId }) => sourceId)
  );
  const savedIds = new Set((saved.unit.sources ?? []).map(({ id }) => id));
  return (publishable.sources ?? [])
    .map(({ id }) => id)
    .filter(
      (id) =>
        reaching.has(id) &&
        (!savedIds.has(id) ||
          !isEqual(readSourceFlow(saved.unit, id), readSourceFlow(publishable, id)))
    );
};
