/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import {
  MAX_STREAMS_UNIT_STATS_COMPONENTS,
  streamsUnitIdentifierSchema,
} from '@kbn/streams-schema';
import type { StreamsUnit } from '@kbn/streams-schema';
import { z, lazySchema } from '@kbn/zod/v4';
import dedent from 'dedent';
import { STREAMS_DEFAULT_UNIT_ID } from '../../../common/constants';
import {
  readFailureStoreErrors,
  writesToThisCluster,
} from '../../lib/unit_copilot/read_failure_store_errors';
import { NO_DATA, summarizeUnitStats } from '../../lib/unit_copilot/summarize_unit_stats';
import {
  STREAMS_DESIGN_UNIT_TOOL_ID as DESIGN_UNIT,
  STREAMS_GET_UNIT_STATS_TOOL_ID as GET_UNIT_STATS,
  STREAMS_GET_UNIT_TOOL_ID as GET_UNIT,
} from './tool_ids';
import { getUnitClients } from './unit_access';
import type { UnitToolDependencies } from './unit_access';
import { findConversationUnit } from './unit_attachment_type';
import {
  describeLiveness,
  getSavedUnit,
  getUnitLiveness,
  toUnitToolFailure,
} from './unit_tool_utils';

const STATS_WINDOWS_MS = {
  last_15_minutes: 15 * 60 * 1000,
  last_hour: 60 * 60 * 1000,
  last_24_hours: 24 * 60 * 60 * 1000,
} as const;
type StatsWindow = keyof typeof STATS_WINDOWS_MS;
const STATS_WINDOWS = Object.keys(STATS_WINDOWS_MS) as [StatsWindow, ...StatsWindow[]];
const DEFAULT_STATS_WINDOW: StatsWindow = 'last_15_minutes';

const getUnitStatsSchema = lazySchema(() =>
  z.object({
    unit_id: streamsUnitIdentifierSchema
      .optional()
      .describe(
        `Id of the unit to read. Use the unit_id of the Streams Map attachment. Defaults to "${STREAMS_DEFAULT_UNIT_ID}".`
      ),
    window: z
      .enum(STATS_WINDOWS)
      .optional()
      .describe(
        `How far back to look, up to now. Defaults to "${DEFAULT_STATS_WINDOW}", which fits "right now". Use a longer one only when the user asks about a longer time.`
      ),
    components: z
      .array(
        z.object({
          kind: z.enum(['source', 'processor', 'destination']),
          id: streamsUnitIdentifierSchema,
        })
      )
      .max(MAX_STREAMS_UNIT_STATS_COMPONENTS)
      .optional()
      .describe(
        'The components to read, by kind and id. Name them when the question is about one node of the Map. Leave out to read every source, processor and destination of the unit, which is what a question about the whole pipeline needs.'
      ),
  })
);

const RESULT_NOTE =
  `Rates are averages over the window. "${NO_DATA}" means the component reported nothing in the window, which is not the same as zero. ` +
  'findings is what the numbers show, worked out for you: start your answer from it. ' +
  'When it is empty, nothing in the numbers shows a failure. Say that nothing is failing only when no_failure_numbers is empty too: a component listed there reported no failure numbers, so whether it fails is not known. ' +
  'top_failure_causes of a destination is what its failed items have in common, highest rate first: the data stream or index, the HTTP status and the error type when they were reported. ' +
  'kept_in_failure_store means the data stream rejected those documents and kept them in its failure store, so they are not lost and not in the data stream either; failure_store_errors then gives the error types that store holds for the window, each with one message as an example. Quote the message when it names the field or value at fault. ' +
  'The numbers are of the saved unit that is running.';

// The failure stores read for one answer, the ones that took the most first.
const MAX_FAILURE_STORES = 5;

const UNSAVED_NOTE =
  ' The Streams Map has unsaved changes, which are not running: a component that exists only in the draft has no numbers yet.';

const uniqueRefs = (refs: StreamsUnit.StatsComponentRef[]): StreamsUnit.StatsComponentRef[] => {
  const seen = new Set<string>();
  return refs.filter(({ kind, id }) => {
    const key = `${kind}:${id}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
};

const isInUnit = (
  unit: StreamsUnit.Configuration,
  { kind, id }: StreamsUnit.StatsComponentRef
): boolean => {
  const components = {
    source: unit.sources,
    processor: unit.processors ?? [],
    destination: unit.destinations,
  }[kind];
  return components.some((component) => component.id === id);
};

/** Tool that reads how the saved unit behind the Streams Map is running: rates, failures and what they show. */
export const createGetUnitStatsTool = (
  deps: UnitToolDependencies
): BuiltinToolDefinition<typeof getUnitStatsSchema> => ({
  id: GET_UNIT_STATS,
  type: ToolType.builtin,
  description: dedent(`
    Reads how the pipeline behind the Streams Map is running: what each source accepts, what each processor handles and fails, what each destination receives, fails and writes to, and whether the unit is up

    **When to use:**
    - The user asks whether data is flowing or arriving, how much, which data streams are written, or why nothing reaches a destination
    - The user asks whether anything is failing, slow or refused
    - The user asks how one node is running, or to explain a node with its numbers and errors: pass only the components of that node
    - Before you say that a pipeline works: the unit being valid does not mean data flows

    **When NOT to use:**
    - To see how the pipeline is built, where it sends data or what a node does: the Streams Map attachment or ${GET_UNIT} holds that
    - To change the unit: use ${DESIGN_UNIT}
    - To look inside the records: this returns counts, rates and the errors of rejected documents, not the records

    **Result:** findings (what the numbers show, each with the components it is about), no_failure_numbers (the components whose failures are not known), and per source, processor and destination its rates. A failing destination also has what its failures have in common, and why its data stream rejected documents. Nothing is changed.
  `),
  tags: ['streams'],
  annotations: {
    title: 'Get Streams Map pipeline stats',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  excludeFromMcp: true,
  schema: getUnitStatsSchema,
  handler: async (
    { unit_id: unitId = STREAMS_DEFAULT_UNIT_ID, window = DEFAULT_STATS_WINDOW, components },
    { request, spaceId, attachments }
  ) => {
    try {
      const { logger } = deps;
      const clients = await getUnitClients({ ...deps, request, spaceId, privilege: 'read' });
      const { unitStatsClient, scopedClusterClient } = clients;

      const stored = await getSavedUnit({ clients, logger, unitId });
      if (!stored) {
        return {
          results: [
            {
              type: ToolResultType.other,
              data: {
                unit_id: unitId,
                exists: false,
                note: 'Nothing was saved for this unit yet, so nothing is running and there are no numbers.',
              },
            },
          ],
        };
      }

      const { unit } = stored;
      const refs = components ? uniqueRefs(components) : undefined;
      const now = new Date();
      const timeRange = {
        start: new Date(now.getTime() - STATS_WINDOWS_MS[window]).toISOString(),
        end: now.toISOString(),
      };
      const destinationIds = refs
        ? refs.flatMap(({ kind, id }) => (kind === 'destination' ? [id] : []))
        : unit.destinations.map(({ id }) => id);

      // The answer stands without the liveness, the collections and the causes, so none may fail it.
      const [stats, liveness, collections, failureCauses] = await Promise.all([
        unitStatsClient.getStats({
          unitId,
          unit,
          request: { filter: { time_range: timeRange }, ...(refs ? { components: refs } : {}) },
          now,
        }),
        getUnitLiveness({ clients, logger, unitId, stored }),
        unitStatsClient
          .getDestinationCollections({ unitId, destinationIds, window: timeRange })
          .catch((error) => {
            logger.debug(
              `Could not read what the destinations of Streams unit [${unitId}] wrote to: ${error}`
            );
            return undefined;
          }),
        unitStatsClient
          .getDestinationFailureCauses({ unitId, destinationIds, window: timeRange })
          .catch((error) => {
            logger.debug(
              `Could not read why the destinations of Streams unit [${unitId}] fail: ${error}`
            );
            return undefined;
          }),
      ]);

      // Only a destination that writes to this cluster names failure stores that can be read here.
      const failureStores = unit.destinations
        .filter(writesToThisCluster)
        .flatMap(({ id }) => failureCauses?.[id] ?? [])
        .filter(({ kept_in_failure_store: kept }) => kept)
        .sort((left, right) => (right.rate.value ?? 0) - (left.rate.value ?? 0))
        .flatMap(({ collection }) => (collection === null ? [] : [collection]));
      const failureStoreErrors =
        failureStores.length > 0
          ? await readFailureStoreErrors({
              esClient: scopedClusterClient.asCurrentUser,
              dataStreams: [...new Set(failureStores)].slice(0, MAX_FAILURE_STORES),
              window: timeRange,
              logger,
            })
          : undefined;

      const notInUnit = (refs ?? []).filter((ref) => !isInUnit(unit, ref));
      const hasUnsavedChanges =
        findConversationUnit(attachments, unitId)?.data.has_unsaved_changes === true;

      return {
        results: [
          {
            type: ToolResultType.other,
            data: {
              unit_id: unitId,
              exists: true,
              window: { name: window, ...stats.meta.window },
              ...describeLiveness(liveness),
              ...summarizeUnitStats({
                unit,
                stats,
                collections,
                failureCauses,
                failureStoreErrors,
                liveness,
              }),
              ...(notInUnit.length > 0 ? { not_in_saved_unit: notInUnit } : {}),
              note: `${RESULT_NOTE}${hasUnsavedChanges ? UNSAVED_NOTE : ''}`,
            },
          },
        ],
      };
    } catch (error) {
      return toUnitToolFailure({
        operation: 'get_unit_stats',
        unitId,
        action: 'read the stats of the unit',
        error,
        logger: deps.logger,
      });
    }
  },
});
