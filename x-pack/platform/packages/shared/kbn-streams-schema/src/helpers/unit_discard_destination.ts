/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_STREAMS_UNIT_DESTINATIONS,
  collectUnitComponentIds,
  streamsSignalSchema,
  type StreamsUnit,
} from '../models/unit';
import { isRecord } from '../shared/type_guards';
import type { UnitDestination } from './unit_destination_targets';

type Configuration = StreamsUnit.Configuration;

/**
 * The built-in destination that drops every record it receives. The names the UI turns into IDs
 * never contain a double hyphen, so a destination a user calls "Streams Discard" cannot take it.
 */
export const DISCARD_DESTINATION_ID = 'streams--discard';

/**
 * `dangling` is a pipeline output to the ID without a declaration: declaring it would turn a broken
 * output into one that silently drops records. `conflict` is any other use of the ID.
 */
export type DiscardState = 'missing' | 'present' | 'dangling' | 'conflict' | 'full' | 'malformed';

const createDiscardDestination = (): UnitDestination => ({
  id: DISCARD_DESTINATION_ID,
  type: 'nop',
  supported_telemetry: [...streamsSignalSchema.options],
});

/** Whether a destination is the built-in one. It goes by the declaration, never by the name. */
export const isDiscardDestination = ({
  id,
  type,
  supported_telemetry: signals,
  config,
}: UnitDestination): boolean =>
  id === DISCARD_DESTINATION_ID &&
  type === 'nop' &&
  Array.isArray(signals) &&
  signals.length === streamsSignalSchema.options.length &&
  streamsSignalSchema.options.every((signal) => signals.includes(signal)) &&
  (config === undefined || (Array.isArray(config) && config.length === 0));

const isListOf = <Item>(value: unknown, isItem: (item: unknown) => item is Item): value is Item[] =>
  Array.isArray(value) && value.every(isItem);

const isString = (value: unknown): value is string => typeof value === 'string';

/** Every destination the pipelines send records to, or undefined when one cannot be read. */
const readOutputIds = (pipelines: ReadonlyArray<Record<string, unknown>>): string[] | undefined => {
  const outputs: string[] = [];
  for (const { config } of pipelines) {
    if (!isListOf(config, isRecord)) {
      return undefined;
    }
    for (const { name, value } of config) {
      if (name === 'destinations') {
        if (!isListOf(value, isString)) {
          return undefined;
        }
        outputs.push(...value);
      }
      if (name === 'routes') {
        if (!isListOf(value, isRecord)) {
          return undefined;
        }
        for (const { destinations = [] } of value) {
          if (!isListOf(destinations, isString)) {
            return undefined;
          }
          outputs.push(...destinations);
        }
      }
    }
  }
  return outputs;
};

/** The parts the rule needs. The unit routes call this before anything validated the unit. */
const readUnit = (
  unit: unknown
): { destinations: Array<Record<string, unknown>>; outputIds: string[] } | undefined => {
  if (!isRecord(unit)) {
    return undefined;
  }
  const { sources = [], processors = [], destinations = [], pipelines = [] } = unit;
  if (
    !isListOf(sources, isRecord) ||
    !isListOf(processors, isRecord) ||
    !isListOf(destinations, isRecord) ||
    !isListOf(pipelines, isRecord)
  ) {
    return undefined;
  }
  const outputIds = readOutputIds(pipelines);
  return outputIds && { destinations, outputIds };
};

/** Whether a pipeline sends records to the reserved ID, directly or from a rule. */
export const referencesDiscard = (unit: Configuration): boolean =>
  readUnit(unit)?.outputIds.includes(DISCARD_DESTINATION_ID) ?? false;

export const getDiscardState = (unit: Configuration): DiscardState => {
  const readable = readUnit(unit);
  if (!readable) {
    return 'malformed';
  }
  const uses = collectUnitComponentIds(unit).filter((id) => id === DISCARD_DESTINATION_ID).length;
  if (uses > 0) {
    return uses === 1 && unit.destinations?.some(isDiscardDestination) ? 'present' : 'conflict';
  }
  if (readable.outputIds.includes(DISCARD_DESTINATION_ID)) {
    return 'dangling';
  }
  return readable.destinations.length >= MAX_STREAMS_UNIT_DESTINATIONS ? 'full' : 'missing';
};

/**
 * Adds the built-in Discard destination to a unit that does not have it. Any other unit comes back
 * as it is, so existing components and connections never change.
 */
export const withDiscardDestination = (unit: Configuration): Configuration =>
  getDiscardState(unit) === 'missing'
    ? { ...unit, destinations: [...(unit.destinations ?? []), createDiscardDestination()] }
    : unit;
