/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { nodeBuilder } from '@kbn/es-query';
import type { Logger } from '@kbn/core/server';
import type { IEventLogClient } from '@kbn/event-log-plugin/server';
import type { StringInterval } from '../../application/gaps/types';
import { RULE_SAVED_OBJECT_TYPE } from '../../saved_objects';
import { buildGapsFilter } from './build_gaps_filter';
import { transformToGap } from './transforms/transform_to_gap';

// More than 1, so that a newer gap with an earlier end (Kibana nodes with different clocks) does not hide the latest end.
const NEWEST_GAPS_TO_READ = 10;

/**
 * Returns the part of a new gap range after the latest end of the newest overlapping gaps of the rule.
 */
export const getUncoveredGapRange = async ({
  eventLogClient,
  logger,
  ruleId,
  spaceId,
  range,
}: {
  eventLogClient: IEventLogClient;
  logger: Logger;
  ruleId: string;
  spaceId: string;
  range: StringInterval;
}): Promise<StringInterval | null> => {
  try {
    const newestGaps = await eventLogClient.findEventsWithAuthFilter(
      RULE_SAVED_OBJECT_TYPE,
      [ruleId],
      nodeBuilder.is('rule.id', ruleId),
      spaceId,
      {
        filter: buildGapsFilter({ start: range.gte, end: range.lte }),
        sort: [{ sort_field: '@timestamp', sort_order: 'desc' }],
        per_page: NEWEST_GAPS_TO_READ,
      }
    );

    const start = Math.max(
      Date.parse(range.gte),
      ...transformToGap(newestGaps).map((gap) => gap.range.lte.getTime())
    );

    return start < Date.parse(range.lte)
      ? { gte: new Date(start).toISOString(), lte: range.lte }
      : null;
  } catch (err) {
    logger.warn(
      `Failed to find existing gaps for rule ${ruleId}, reporting the full gap: ${err.message}`
    );
    return range;
  }
};
