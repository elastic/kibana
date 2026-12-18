/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { Logger } from '@kbn/core/server';
import type { StreamsUnit } from '@kbn/streams-schema';
import { StreamsUnitService } from '../../lib/saved_objects/streams_unit_service';
import type { StoredUnit } from '../../lib/saved_objects/streams_unit_service';
import { StatusError } from '../../lib/streams/errors/status_error';
import type { RouteHandlerScopedClients } from '../../routes/types';
import { UnitAccessError } from './unit_access';

type Liveness = StreamsUnit.HealthResponse['liveness'];

/** An error result of a unit tool, with a message written for the agent to pass on. */
export const toUnitToolError = ({
  operation,
  unitId,
  message,
  details = {},
}: {
  operation: string;
  unitId: string;
  message: string;
  details?: Record<string, unknown>;
}) => ({
  results: [
    {
      type: ToolResultType.error as const,
      data: { message, unit_id: unitId, operation, ...details },
    },
  ],
});

/** The error result for what a unit tool threw: a refusal as it is, anything else behind what the tool was doing. */
export const toUnitToolFailure = ({
  operation,
  unitId,
  action,
  error,
  logger,
}: {
  operation: string;
  unitId: string;
  /** What the tool was doing, to follow "Could not": "read the unit", for example. */
  action: string;
  error: unknown;
  logger: Logger;
}) => {
  if (error instanceof UnitAccessError) {
    return toUnitToolError({ operation, unitId, message: error.message });
  }
  const message = `Could not ${action} "${unitId}": ${
    error instanceof Error ? error.message : String(error)
  }`;
  logger.debug(message);
  return toUnitToolError({ operation, unitId, message });
};

/** The saved unit, or undefined when nothing was saved under the id yet. */
export const getSavedUnit = async ({
  clients: { unitSoClient },
  logger,
  unitId,
}: {
  clients: Pick<RouteHandlerScopedClients, 'unitSoClient'>;
  logger: Logger;
  unitId: string;
}): Promise<StoredUnit | undefined> => {
  try {
    return await new StreamsUnitService({ soClient: unitSoClient, logger }).getUnit(unitId);
  } catch (error) {
    if (error instanceof StatusError && error.statusCode === 404) {
      return undefined;
    }
    throw error;
  }
};

/** The liveness of a saved unit, or undefined when it cannot be read, so that it fails no answer. */
export const getUnitLiveness = async ({
  clients: { unitStatsClient },
  logger,
  unitId,
  stored,
}: {
  clients: Pick<RouteHandlerScopedClients, 'unitStatsClient'>;
  logger: Logger;
  unitId: string;
  stored: StoredUnit;
}): Promise<Liveness | undefined> => {
  try {
    return await unitStatsClient.getUnitLiveness({
      unitId,
      firstPublishedAt: stored.metadata.first_published_at,
    });
  } catch (error) {
    logger.debug(`Could not read the liveness of Streams unit [${unitId}]: ${error}`);
    return undefined;
  }
};

/** How a tool result carries the liveness, or says that it could not be read. */
export const describeLiveness = (liveness: Liveness | undefined) =>
  liveness ? { liveness } : { liveness_note: 'Liveness could not be read.' };
