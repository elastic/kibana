/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Unit } from '../../services/unit_repository';
import type { StreamsTelemetryClient } from '../../telemetry/client';
import type {
  StreamsDestinationCreatedProps,
  StreamsSourceCreatedProps,
} from '../../telemetry/unit_types';
import { toSourceType, toStorageType } from '../../telemetry/unit_value_sets';
import { getConfiguredDestinations, getUnitDestinations } from './destinations/destination_models';
import { getConfiguredSources, getUnitSources } from './sources/source_models';

export const getCreatedComponents = (
  before: Unit,
  after: Unit
): { sources: StreamsSourceCreatedProps[]; destinations: StreamsDestinationCreatedProps[] } => {
  const knownSourceIds = new Set(getUnitSources(before).map(({ id }) => id));
  const sources = getConfiguredSources(after);
  const createdSources = sources
    .filter(({ id }) => !knownSourceIds.has(id))
    .map(({ type }) => ({
      source_type: toSourceType(type),
      instances_of_type: sources.filter((source) => source.type === type).length,
    }));

  const knownDestinationIds = new Set(getUnitDestinations(before).map(({ id }) => id));
  const destinations = getConfiguredDestinations(after);
  const createdDestinations = destinations
    .filter(({ id }) => !knownDestinationIds.has(id))
    .map((destination) => {
      const storageType = toStorageType(destination.type);
      return {
        storage_type: storageType,
        ...(destination.type === 's3'
          ? {}
          : {
              writing_mode:
                destination.mode === 'auto' ? ('automatic' as const) : ('fixed' as const),
            }),
        destinations_of_type: destinations.filter(({ type }) => toStorageType(type) === storageType)
          .length,
      };
    });

  return { sources: createdSources, destinations: createdDestinations };
};

/** Reports the managed sources and destinations that `after` adds to the persisted `before`. */
export const trackCreatedComponents = (
  telemetryClient: Pick<StreamsTelemetryClient, 'trackSourceCreated' | 'trackDestinationCreated'>,
  before: Unit,
  after: Unit
): void => {
  const { sources, destinations } = getCreatedComponents(before, after);
  sources.forEach((source) => telemetryClient.trackSourceCreated(source));
  destinations.forEach((destination) => telemetryClient.trackDestinationCreated(destination));
};
