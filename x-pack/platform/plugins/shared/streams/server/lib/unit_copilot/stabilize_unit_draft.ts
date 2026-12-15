/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual, sortBy } from 'lodash';
import type { StreamsUnit } from '@kbn/streams-schema';

type UnitConfiguration = StreamsUnit.Configuration;
type Pipeline = UnitConfiguration['pipelines'][number];

interface ConfigEntryLike {
  name: string;
  telemetry?: readonly string[];
}

interface ComponentLike {
  id: string;
  config?: readonly ConfigEntryLike[];
}

/** The order the Streams Map writes the entries of a pipeline in. */
const PIPELINE_ENTRY_ORDER = ['sources', 'processors', 'destinations', 'routes'];

const entryKey = ({ name, telemetry }: ConfigEntryLike): string =>
  `${name}\u0000${[...(telemetry ?? [])].sort().join(',')}`;

/** Config entries are read by name and scope, so their order says nothing. */
const withSortedEntries = <T extends ComponentLike>(component: T): T =>
  component.config ? { ...component, config: sortBy(component.config, entryKey) } : component;

const isSameComponent = (left: ComponentLike, right: ComponentLike): boolean =>
  isEqual(withSortedEntries(left), withSortedEntries(right));

const withMapEntryOrder = (pipeline: Pipeline): Pipeline => ({
  ...pipeline,
  config: sortBy(pipeline.config, ({ name }) => PIPELINE_ENTRY_ORDER.indexOf(name)),
});

/**
 * The drafted list with every component the draft did not really change put back exactly as it
 * is on the Map, and in the Map's order, followed by what the draft adds.
 */
const stabilizeList = <T extends ComponentLike>(
  drafted: readonly T[],
  current: readonly T[],
  tidy: (component: T) => T = (component) => component
): T[] => {
  const draftedById = new Map(drafted.map((component) => [component.id, component]));
  const currentIds = new Set(current.map(({ id }) => id));
  const kept = current.flatMap((original) => {
    const candidate = draftedById.get(original.id);
    if (!candidate) {
      return [];
    }
    return [isSameComponent(candidate, original) ? original : tidy(candidate)];
  });
  const added = drafted.filter(({ id }) => !currentIds.has(id)).map(tidy);
  return [...kept, ...added];
};

/**
 * Removes the differences between a draft and the unit on the Map that mean nothing: config
 * entries and components in another order. A model rewrites the whole unit and does not always
 * copy it letter for letter, and without this the Map would show such a component as changed.
 */
export const stabilizeUnitDraft = ({
  unit,
  currentUnit,
}: {
  unit: UnitConfiguration;
  currentUnit: UnitConfiguration;
}): UnitConfiguration => {
  const processors = stabilizeList(unit.processors ?? [], currentUnit.processors ?? []);
  return {
    sources: stabilizeList(unit.sources, currentUnit.sources),
    ...(processors.length > 0 || currentUnit.processors !== undefined ? { processors } : {}),
    destinations: stabilizeList(unit.destinations, currentUnit.destinations),
    pipelines: stabilizeList(unit.pipelines, currentUnit.pipelines, withMapEntryOrder),
  };
};
