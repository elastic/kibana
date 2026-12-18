/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment';
import type { ISavedObjectsRepository, Logger, SavedObjectsFindOptions } from '@kbn/core/server';
import { type KueryNode, nodeTypes } from '@kbn/es-query';
import { groupBy, partition } from 'lodash';
import { USAGE_COUNTERS_KEEP_DOCS_FOR_DAYS } from './constants';
import { type UsageCountersSavedObjectAttributes, USAGE_COUNTERS_SAVED_OBJECT_TYPE } from '..';
import type { IUsageCounter } from '../usage_counter';
import { usageCountersSearchParamsToKueryFilter } from '../common/kuery_utils';

// Process 1000 at a time as a compromise of speed and overload
const ROLLUP_BATCH_SIZE = 1000;
// Bounds the work of a single run (the next run picks up what's left)
const MAX_BATCHES_PER_QUERY = 100;

interface RollupQuery {
  /** Used for logging purposes only */
  name: string;
  filter: KueryNode;
}

export async function rollUsageCountersIndices({
  logger,
  getRegisteredUsageCounters,
  internalRepository,
  now = moment(),
}: {
  logger: Logger;
  getRegisteredUsageCounters: () => IUsageCounter[];
  internalRepository?: ISavedObjectsRepository;
  now?: moment.Moment;
}) {
  if (!internalRepository) {
    return;
  }

  let cleanupCounter = 0;

  try {
    const [customRetentionCounters, defaultRetentionCounters] = partition(
      getRegisteredUsageCounters(),
      ({ retentionPeriodDays }) => typeof retentionPeriodDays === 'number'
    );

    const queries: RollupQuery[] = [
      // A single sweep for all the domains using the default retention period
      {
        name: 'default retention',
        filter: buildDefaultRetentionFilter({
          customRetentionDomainIds: customRetentionCounters.map(({ domainId }) => domainId),
          defaultRetentionDomainIds: defaultRetentionCounters.map(({ domainId }) => domainId),
          now,
        }),
      },
      ...customRetentionCounters.map(({ domainId, retentionPeriodDays }) => ({
        name: `domain '${domainId}'`,
        filter: usageCountersSearchParamsToKueryFilter({
          domainId,
          to: getRetentionLimit(now, retentionPeriodDays),
        }),
      })),
    ];

    for (const query of queries) {
      cleanupCounter += await deleteOldCounters({ logger, internalRepository, query });
    }
  } catch (err) {
    logger.warn(`Failed to rollup Usage Counters saved objects.`);
    logger.warn(err);
  }

  if (cleanupCounter) {
    logger.debug(`[Rollups] Cleaned ${cleanupCounter} Usage Counters saved objects`);
  }
  return cleanupCounter;
}

// get documents that are OLDER than the retention period
const getRetentionLimit = (
  now: moment.Moment,
  retentionPeriodDays: number = USAGE_COUNTERS_KEEP_DOCS_FOR_DAYS
) =>
  moment(now)
    .subtract(1 + retentionPeriodDays, 'days')
    .toISOString();

/**
 * Matches the documents older than the default retention period that belong to a registered
 * domain without a custom retention, or that were reported from the UI (whose domains are
 * never registered, so they can't define a custom retention).
 * Server-side counters of unregistered domains are left alone: their domain might define a
 * custom retention on another node (e.g. if the plugin owning it is disabled on this one).
 */
const buildDefaultRetentionFilter = ({
  customRetentionDomainIds,
  defaultRetentionDomainIds,
  now,
}: {
  customRetentionDomainIds: string[];
  defaultRetentionDomainIds: string[];
  now: moment.Moment;
}): KueryNode => {
  const filters = [
    usageCountersSearchParamsToKueryFilter({ to: getRetentionLimit(now) }),
    nodeTypes.function.buildNode('or', [
      usageCountersSearchParamsToKueryFilter({ source: 'ui' }),
      ...defaultRetentionDomainIds.map(buildDomainIdNode),
    ]),
  ];
  if (customRetentionDomainIds.length > 0) {
    filters.push(
      nodeTypes.function.buildNode(
        'not',
        nodeTypes.function.buildNode('or', customRetentionDomainIds.map(buildDomainIdNode))
      )
    );
  }
  return nodeTypes.function.buildNode('and', filters);
};

const buildDomainIdNode = (domainId: string): KueryNode =>
  nodeTypes.function.buildNode(
    'is',
    `${USAGE_COUNTERS_SAVED_OBJECT_TYPE}.attributes.domainId`,
    domainId
  );

async function deleteOldCounters({
  logger,
  internalRepository,
  query: { name, filter },
}: {
  logger: Logger;
  internalRepository: ISavedObjectsRepository;
  query: RollupQuery;
}): Promise<number> {
  let deleted = 0;

  for (let batch = 0; batch < MAX_BATCHES_PER_QUERY; batch++) {
    const findParams: SavedObjectsFindOptions = {
      type: USAGE_COUNTERS_SAVED_OBJECT_TYPE,
      filter,
      sortField: 'updated_at',
      sortOrder: 'asc',
      namespaces: ['*'],
      perPage: ROLLUP_BATCH_SIZE,
    };

    const { saved_objects: oldCounterDocs } =
      await internalRepository.find<UsageCountersSavedObjectAttributes>(findParams);

    if (!oldCounterDocs.length) {
      break;
    }

    const toDelete = oldCounterDocs.map(({ id, type, namespaces }) => ({
      id,
      type,
      namespace: namespaces?.[0] ?? 'default',
    }));

    logger.debug(
      `[Rollups] Cleaning ${toDelete.length} old Usage Counters saved objects (${name})`
    );

    const toDeleteByNamespace = groupBy(toDelete, 'namespace');

    // perform a Bulk delete for each namespace
    const results = await Promise.all(
      Object.entries(toDeleteByNamespace).map(([namespace, counters]) =>
        internalRepository.bulkDelete(
          counters.map(({ namespace: _, ...props }) => ({ ...props })),
          { namespace }
        )
      )
    );
    const statuses = results.flatMap((result) => result.statuses);
    deleted += statuses.filter(({ success }) => success).length;
    // Other Kibana nodes run the same cleanup, so they may have deleted some of the documents already
    const goneInBatch = statuses.filter(
      ({ success, error }) => success || error?.statusCode === 404
    ).length;

    if (goneInBatch === 0) {
      // the next batch would find the same documents again
      logger.warn(
        `[Rollups] Failed to delete any of the ${toDelete.length} old Usage Counters saved objects (${name})`
      );
      break;
    }

    if (toDelete.length < ROLLUP_BATCH_SIZE) {
      // no more old documents to clean up
      break;
    }
  }

  return deleted;
}
