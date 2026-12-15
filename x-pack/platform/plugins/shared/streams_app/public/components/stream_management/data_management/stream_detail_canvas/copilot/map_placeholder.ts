/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import { createDefaultUnit, type Unit } from '../../../../../services/unit_repository';

type UnitConfiguration = Unit['unit'];

interface MapPlaceholder {
  source: UnitConfiguration['sources'][number];
  destination: UnitConfiguration['destinations'][number];
  pipeline: UnitConfiguration['pipelines'][number];
}

/**
 * Until the default unit is saved for the first time, the Map starts from a client-side
 * placeholder: a `nop` source wired to a `debug` destination. The Map draws neither, so the user
 * sees an empty Map while the unit is not empty.
 */
const getMapPlaceholder = (): MapPlaceholder => {
  const {
    sources: [source],
    destinations: [destination],
    pipelines: [pipeline],
  } = createDefaultUnit().unit;
  return { source, destination, pipeline };
};

const mentions = (value: unknown, id: string): boolean => {
  if (typeof value === 'string') {
    return value === id;
  }
  if (Array.isArray(value)) {
    return value.some((item) => mentions(item, id));
  }
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.values(value).some((item) => mentions(item, id))
  );
};

/** The placeholder of `unit`, when it is still there untouched and nothing else is wired to it. */
const findMapPlaceholder = (unit: UnitConfiguration): MapPlaceholder | undefined => {
  const placeholder = getMapPlaceholder();
  const { source, destination, pipeline } = placeholder;
  const otherPipelines = unit.pipelines.filter((candidate) => !isEqual(candidate, pipeline));
  const isUntouched =
    unit.sources.some((candidate) => isEqual(candidate, source)) &&
    unit.destinations.some((candidate) => isEqual(candidate, destination)) &&
    otherPipelines.length < unit.pipelines.length &&
    !otherPipelines.some(
      ({ config }) => mentions(config, source.id) || mentions(config, destination.id)
    );
  return isUntouched ? placeholder : undefined;
};

/** The unit as the user sees it on the Map: without the placeholder the Map does not draw. */
export const withoutMapPlaceholder = (unit: UnitConfiguration): UnitConfiguration => {
  const placeholder = findMapPlaceholder(unit);
  if (!placeholder) {
    return unit;
  }
  return {
    ...unit,
    sources: unit.sources.filter(({ id }) => id !== placeholder.source.id),
    destinations: unit.destinations.filter(({ id }) => id !== placeholder.destination.id),
    pipelines: unit.pipelines.filter(({ id }) => id !== placeholder.pipeline.id),
  };
};

const idsOf = ({
  sources,
  processors = [],
  destinations,
  pipelines,
}: UnitConfiguration): Set<string> =>
  new Set([...sources, ...processors, ...destinations, ...pipelines].map(({ id }) => id));

/**
 * Puts the placeholder of `current` back into a unit that was made from what the user sees, so
 * the Map does not report components the user never saw as removed. A unit that uses one of the
 * placeholder's ids is left as it is: it replaces the placeholder.
 */
export const withMapPlaceholderOf = (
  unit: UnitConfiguration,
  current: UnitConfiguration
): UnitConfiguration => {
  const placeholder = findMapPlaceholder(current);
  if (!placeholder) {
    return unit;
  }
  const { source, destination, pipeline } = placeholder;
  const ids = idsOf(unit);
  if ([source, destination, pipeline].some(({ id }) => ids.has(id))) {
    return unit;
  }
  return {
    ...unit,
    sources: [source, ...unit.sources],
    destinations: [destination, ...unit.destinations],
    pipelines: [pipeline, ...unit.pipelines],
  };
};
