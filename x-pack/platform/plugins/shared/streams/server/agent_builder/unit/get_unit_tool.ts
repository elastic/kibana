/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { streamsUnitIdentifierSchema } from '@kbn/streams-schema';
import { z, lazySchema } from '@kbn/zod/v4';
import dedent from 'dedent';
import { STREAMS_DEFAULT_UNIT_ID } from '../../../common/constants';
import { StreamsUnitService } from '../../lib/saved_objects/streams_unit_service';
import { StatusError } from '../../lib/streams/errors/status_error';
import { serializeUnitYaml } from '../../lib/unit_config/unit_yaml';
import {
  STREAMS_DESIGN_UNIT_TOOL_ID as DESIGN_UNIT,
  STREAMS_GET_UNIT_TOOL_ID as GET_UNIT,
} from './tool_ids';
import { getUnitClients, UnitAccessError } from './unit_access';
import type { UnitToolDependencies } from './unit_access';

const getUnitSchema = lazySchema(() =>
  z.object({
    unit_id: streamsUnitIdentifierSchema
      .optional()
      .describe(
        `Id of the unit to read. Use the unit_id of the Streams Map attachment. Defaults to "${STREAMS_DEFAULT_UNIT_ID}".`
      ),
  })
);

const toErrorResult = (message: string, unitId: string) => ({
  results: [
    {
      type: ToolResultType.error as const,
      data: { message, unit_id: unitId, operation: 'get_unit' },
    },
  ],
});

/** Tool that reads the saved unit behind the Streams Map and whether its collector is up. */
export const createGetUnitTool = (
  deps: UnitToolDependencies
): BuiltinToolDefinition<typeof getUnitSchema> => ({
  id: GET_UNIT,
  type: ToolType.builtin,
  description: dedent(`
    Reads the saved pipeline configuration (unit) behind the Streams Map and whether it is running: its sources, processors, destinations and the pipelines that wire them, as YAML, plus the liveness its collector reports.

    **When to use:**
    - The user asks what is deployed, what a pipeline does, where a signal goes, or whether the unit is up
    - No Streams Map attachment is in the conversation
    - The Streams Map attachment has unsaved changes and you need what is saved, to say what differs

    **When NOT to use:**
    - To see what the user is looking at: the Streams Map attachment already holds it, unsaved edits included
    - To change the unit: use ${DESIGN_UNIT}

    **Result:** unit_yaml (the saved unit, without secrets), exists (false when nothing was saved yet), and liveness when the unit was saved.
  `),
  tags: ['streams'],
  annotations: {
    title: 'Get Streams Map pipeline',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  schema: getUnitSchema,
  handler: async ({ unit_id: unitId = STREAMS_DEFAULT_UNIT_ID }, { request, spaceId }) => {
    try {
      const { unitSoClient, unitStatsClient } = await getUnitClients({
        ...deps,
        request,
        spaceId,
        privilege: 'read',
      });
      const service = new StreamsUnitService({ soClient: unitSoClient, logger: deps.logger });

      const stored = await service.getUnit(unitId).catch((error) => {
        if (error instanceof StatusError && error.statusCode === 404) {
          return undefined;
        }
        throw error;
      });
      if (!stored) {
        return {
          results: [
            {
              type: ToolResultType.other,
              data: {
                unit_id: unitId,
                exists: false,
                note: `Nothing was saved for this unit yet, so nothing is running. Use ${DESIGN_UNIT} to draft a first pipeline.`,
              },
            },
          ],
        };
      }

      const liveness = await unitStatsClient
        .getUnitLiveness({ unitId, firstPublishedAt: stored.metadata.first_published_at })
        .catch((error) => {
          deps.logger.debug(`Could not read the liveness of Streams unit [${unitId}]: ${error}`);
          return undefined;
        });

      return {
        results: [
          {
            type: ToolResultType.other,
            data: {
              unit_id: unitId,
              exists: true,
              unit_yaml: serializeUnitYaml(stored.unit),
              ...(liveness ? { liveness } : { liveness_note: 'Liveness could not be read.' }),
            },
          },
        ],
      };
    } catch (error) {
      if (error instanceof UnitAccessError) {
        return toErrorResult(error.message, unitId);
      }
      const message = error instanceof Error ? error.message : String(error);
      return toErrorResult(`Could not read the unit "${unitId}": ${message}`, unitId);
    }
  },
});
