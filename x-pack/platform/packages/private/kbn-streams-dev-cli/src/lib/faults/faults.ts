/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFailError } from '@kbn/dev-cli-errors';
import type { StreamsUnit } from '@kbn/streams-schema';
import type { UnitCollectorDeployment } from '../platform/stream_units';

export const FAULT_KINDS = ['revoke-destination-keys', 'stop-collector', 'restore'] as const;
export type FaultKind = (typeof FAULT_KINDS)[number];

export const isFaultKind = (value: string): value is FaultKind =>
  (FAULT_KINDS as readonly string[]).includes(value);

/** The name Kibana gives the key it mints for a local Elasticsearch destination. */
export const destinationKeyName = (destinationId: string): string =>
  `streams-destination-${destinationId}`;

/**
 * The destinations whose keys Kibana minted: the local Elasticsearch ones. With `requested`,
 * only those, and a name the unit does not have is an error.
 */
export const selectKeyedDestinations = (
  unit: StreamsUnit.Configuration,
  requested: string[]
): string[] => {
  const ids = unit.destinations.filter(({ type }) => type === 'elasticsearch').map(({ id }) => id);
  const unknown = requested.filter((id) => !ids.includes(id));
  if (unknown.length > 0) {
    throw createFailError(
      `The published unit has no local Elasticsearch destination named ${unknown.join(', ')}. ` +
        `It has: ${ids.join(', ') || 'none'}.`
    );
  }
  return requested.length > 0 ? requested : ids;
};

/** What a fault does to the outside world, so a test can replace it. */
export interface FaultDeps {
  getPublishedUnit: () => Promise<StreamsUnit.Configuration | undefined>;
  invalidateApiKeysByName: (
    name: string
  ) => Promise<{ invalidated: number; alreadyInvalid: number }>;
  findCollector: () => Promise<UnitCollectorDeployment | undefined>;
  /** The controller that deploys the collector, and puts it back when it is gone. */
  findController: () => Promise<UnitCollectorDeployment | undefined>;
  scale: (deployment: UnitCollectorDeployment, replicas: number) => Promise<void>;
  /** Has Kibana run the checks of a save, with the distributor's validation, and change nothing. */
  validateUnit: (unit: StreamsUnit.Configuration) => Promise<StreamsUnit.ValidateResponse>;
  /** Clears the unit in Kibana, which revokes the keys it minted. */
  resetUnit: () => Promise<void>;
  publishUnit: (unit: StreamsUnit.Configuration) => Promise<void>;
  log: { info: (message: string) => void; warning: (message: string) => void };
}

const getPublishedUnitOrFail = async ({ getPublishedUnit }: FaultDeps) => {
  const unit = await getPublishedUnit();
  if (!unit) {
    throw createFailError('No unit is published. Run `publish` first.');
  }
  return unit;
};

/** Destinations then reject their writes with 401, while Kibana still holds the dead keys. */
export const revokeDestinationKeys = async (
  deps: FaultDeps,
  requested: string[]
): Promise<void> => {
  const unit = await getPublishedUnitOrFail(deps);
  const destinationIds = selectKeyedDestinations(unit, requested);
  if (destinationIds.length === 0) {
    throw createFailError('The published unit has no local Elasticsearch destination.');
  }

  for (const destinationId of destinationIds) {
    const name = destinationKeyName(destinationId);
    const { invalidated, alreadyInvalid } = await deps.invalidateApiKeysByName(name);
    if (invalidated > 0) {
      deps.log.info(`Invalidated ${invalidated} key(s) named ${name}.`);
    } else if (alreadyInvalid > 0) {
      deps.log.info(`The key named ${name} was already invalid.`);
    } else {
      deps.log.warning(`No key is named ${name}, so ${destinationId} still writes.`);
    }
  }
};

/**
 * The collector stops, so its heartbeat stops and the unit shows as down after the threshold.
 * The controller stops first. It owns the collector's Deployment and would start it again.
 */
export const stopCollector = async (deps: FaultDeps): Promise<void> => {
  const collector = await deps.findCollector();
  if (!collector) {
    throw createFailError('The unit has no collector Deployment. Run `status` to see why.');
  }
  const controller = await deps.findController();
  if (!controller) {
    throw createFailError('The controller has no Deployment. Run `status` to see why.');
  }

  if (controller.replicas > 0) {
    await deps.scale(controller, 0);
    deps.log.info(`Stopped ${controller.name}, so it does not start the collector again.`);
  }
  if (collector.replicas > 0) {
    await deps.scale(collector, 0);
    deps.log.info(`Stopped ${collector.name}.`);
  }
};

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Stops before `restore` clears anything when Kibana could not publish the unit again: Kibana is
 * down, it cannot reach the distributor, or the distributor refuses the unit. Clearing first
 * would leave the map with no unit.
 */
const assertUnitCanBePublished = async (
  deps: FaultDeps,
  unit: StreamsUnit.Configuration
): Promise<void> => {
  const validation = await deps.validateUnit(unit).catch((error: unknown) => {
    throw createFailError(
      `Kibana could not validate the unit, so nothing was changed. ${errorMessage(error)}\n` +
        'If Kibana sends its distributor calls to the recording proxy, set ' +
        'xpack.streams.distributor.url back to the distributor and restart it.'
    );
  });
  if (!validation.valid) {
    const diagnostics = validation.diagnostics.map(({ message }) => `  - ${message}`).join('\n');
    throw createFailError(
      `Kibana says the unit is not valid, so nothing was changed.\n${diagnostics}`
    );
  }
};

/**
 * Undoes every fault: starts the controller and the collector if they are stopped, then clears
 * the unit and publishes it again. A republish alone would keep the dead keys, because Kibana
 * only mints a key for a destination that has none stored.
 */
export const restore = async (deps: FaultDeps): Promise<void> => {
  const unit = await getPublishedUnitOrFail(deps);
  await assertUnitCanBePublished(deps, unit);

  // The controller first: publishing needs it to roll the collector out.
  const controller = await deps.findController();
  if (controller && controller.replicas === 0) {
    await deps.scale(controller, 1);
    deps.log.info(`Started ${controller.name}.`);
  }
  const collector = await deps.findCollector();
  if (collector && collector.replicas === 0) {
    await deps.scale(collector, 1);
    deps.log.info(`Started ${collector.name}.`);
  }

  await deps.resetUnit();
  deps.log.info('Kibana cleared the unit and revoked its keys. Publishing it again with new keys…');
  await deps.publishUnit(unit).catch((error: unknown) => {
    throw createFailError(
      `${errorMessage(error)}\nKibana has cleared the unit and the publish failed. Fix the cause, ` +
        'then run `publish` with the template you used to put the unit back.'
    );
  });
};
