/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import type { Logger, StartServicesAccessor } from '@kbn/core/server';
import type { IEventLogger } from '@kbn/event-log-plugin/server';
import type {
  RegisterEntityMaintainerConfig,
  RelationshipsFormat,
  RelationshipsReader,
} from '@kbn/entity-store/server';
import { formatBulkDropSummary } from '@kbn/entity-store/server';
import { multiSeedWalk, type EdgeReader } from '@kbn/graph-algorithms';
import { BLAST_RADIUS_RELATIONSHIPS_SETTING } from '../../../../../common/entity_analytics/blast_radius/constants';
import type { ConfigType } from '../../../../config';
import { buildNamespacedInternalSavedObjectsClientUnsafe } from '../../utils/internal_saved_objects_client';
import { listCrownJewels } from '../crown_jewels';
import { startRunEvents, WRITE_STEP_PHASES } from '../run_events';
import { startRunRecord, type RunRecord } from '../run_record';
import { WALKED_KINDS } from '../walked_kinds';
import { writeBlastRadius } from '../write_blast_radius';

export type BlastRadiusConfig = ConfigType['entityAnalytics']['blastRadius'];
type MaintainerRun = RegisterEntityMaintainerConfig['run'];
type MaintainerState = Awaited<ReturnType<MaintainerRun>>;
type RunResult = { readonly outcome: string } & Readonly<Record<string, number | string>>;

export const toEdgeReader = (
  relationships: RelationshipsReader,
  record?: RunRecord
): EdgeReader => ({
  async *edgesInto(nodeIds) {
    for await (const page of relationships.relationshipsInto(nodeIds)) {
      record?.page(page);
      yield page.map(({ entityId, kind, targetEntityId }) => ({
        fromId: entityId,
        kind,
        toId: targetEntityId,
      }));
    }
  },
});

/** The space's choice of where to read relationships from, read at the start of each run. */
export const readRelationshipsFormat = async (
  getStartServices: StartServicesAccessor,
  namespace: string
): Promise<RelationshipsFormat> => {
  const [coreStart] = await getStartServices();
  const uiSettings = coreStart.uiSettings.asScopedToClient(
    buildNamespacedInternalSavedObjectsClientUnsafe({ coreStart, namespace })
  );
  return uiSettings.get<RelationshipsFormat>(BLAST_RADIUS_RELATIONSHIPS_SETTING);
};

/**
 * The daily job: lists the crown jewels, walks back from all of them at once over the space's
 * relationships, and writes each entity's blast radius. A run that reads more than
 * maxRelationshipsRead writes nothing.
 */
export const createBlastRadiusMaintainer =
  (
    config: BlastRadiusConfig,
    getStartServices: StartServicesAccessor,
    eventLogger: IEventLogger,
    recordLogger: Logger
  ): MaintainerRun =>
  async ({ status, signal, logger, esClient, crudClient, relationshipsClient }) => {
    const { namespace } = status.metadata;
    const { requestsInFlight, maxRelationshipsRead, runRecord } = config;
    const relationshipsFormat = await readRelationshipsFormat(getStartServices, namespace);
    const runId = uuidv4();
    const timestamp = new Date().toISOString();
    const startedAt = Date.now();
    const logRecord = recordLogger.isLevelEnabled('debug');
    const record =
      runRecord || logRecord
        ? startRunRecord({
            runId,
            namespace,
            settings: {
              requestsInFlight,
              maxRelationshipsRead,
              relationships: relationshipsFormat,
            },
            toFile: runRecord,
            logger: logRecord ? recordLogger : undefined,
          })
        : undefined;
    const events = startRunEvents({ eventLogger, logger, runId, namespace });
    logger.info(
      `Blast radius run ${runId} started, reading relationships from ${relationshipsFormat}`
    );

    const finish = async (
      lastRun: RunResult,
      seeds?: Parameters<RunRecord['finish']>[1]
    ): Promise<MaintainerState> => {
      const durationSeconds = Math.round((Date.now() - startedAt) / 1000);
      logger.info(
        `Blast radius run ${runId} ended: ${JSON.stringify({ ...lastRun, durationSeconds })}`
      );
      events.endRun(lastRun);
      const recordPath = await record?.finish(lastRun, seeds);
      if (recordPath) logger.info(`Blast radius run record: ${recordPath}`);
      return {
        lastRun: {
          runId,
          timestamp,
          relationships: relationshipsFormat,
          durationSeconds,
          ...lastRun,
        },
      };
    };

    // The walk ends at its last hop: what follows it, until the walk returns, is the choke points.
    let walkEndedAt: number | undefined;
    try {
      const crownJewelIds = await listCrownJewels(crudClient);
      record?.endPhase('crownJewels');
      events.endPhase('crown-jewels', { crownJewels: crownJewelIds.length });
      if (crownJewelIds.length === 0) return await finish({ outcome: 'no_crown_jewels' });

      const result = await relationshipsClient.withReader(
        {
          format: relationshipsFormat,
          kinds: WALKED_KINDS,
          requestsInFlight,
          signal,
          onSearch: record?.search,
        },
        (reader) =>
          multiSeedWalk(toEdgeReader(reader, record), crownJewelIds, {
            maxEdgesRead: maxRelationshipsRead,
            signal,
            onSeedComputed: record?.seedComputed,
            onHop: (hop) => {
              logger.debug(
                `Blast radius run ${runId} hop ${hop.hop}: ${hop.frontierSize} entities, ${hop.edgesRead} relationships read`
              );
              record?.hop(hop);
              walkEndedAt = Date.now();
            },
          })
      );
      record?.endWalk();
      record?.endPhase('compute');
      const walked = { hops: result.hops, relationshipsRead: result.edgesRead };
      events.endPhase('walk', walked, result.outcome === 'cap' ? undefined : walkEndedAt);
      const totals = { crownJewels: crownJewelIds.length, ...walked };
      if (result.outcome === 'cap') return await finish({ outcome: 'cap', ...totals });
      events.endPhase('choke-points', { entitiesReached: result.nodesReached });

      const written = await writeBlastRadius(
        { crudClient, esClient, namespace, requestsInFlight, signal },
        result,
        { runId, timestamp },
        (step) => {
          record?.endWriteStep(step);
          events.endPhase(WRITE_STEP_PHASES[step]);
        }
      );
      record?.endPhase('writeBack');
      if (written.summaryErrors > 0) {
        logger.warn(
          `Blast radius summaries failed for ${
            written.summaryErrors
          } entities: ${formatBulkDropSummary([...written.summaryErrorsByType])}`
        );
      }
      return await finish(
        {
          outcome: 'completed',
          ...totals,
          entitiesReached: result.nodesReached,
          entitiesWritten: written.entitiesWritten,
          summariesChanged: written.summariesChanged,
          summariesUnchanged: written.summariesUnchanged,
          summaryErrors: written.summaryErrors,
          entitiesCleared: written.entitiesCleared,
        },
        result.seeds
      );
    } catch (error) {
      logger.error(`Blast radius run ${runId} failed: ${error.message}`);
      events.endRun({ outcome: 'failed' }, error.message);
      if (record) await record.finish({ outcome: 'failed', error: error.message });
      throw error;
    }
  };
