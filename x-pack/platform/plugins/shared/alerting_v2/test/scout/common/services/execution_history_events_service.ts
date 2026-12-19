/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client as EsClient } from '@elastic/elasticsearch';
import type { ScoutLogger } from '@kbn/scout';
import { measurePerformanceAsync } from '@kbn/scout';
import type { IEvent } from '@kbn/event-log-plugin/server';
import { SAVED_OBJECT_REL_PRIMARY } from '@kbn/event-log-plugin/server';
import { ACTION_POLICY_SAVED_OBJECT_TYPE } from '../../../../common/saved_object_types';
import {
  ACTION_POLICY_EVENT_PROVIDER,
  type ActionPolicyEventAction,
} from '../../../../server/lib/services/event_log_service/constants';

const EVENT_LOG_DATA_STREAM = '.kibana-event-log-ds';
const EVENT_LOG_INDEX_PATTERN = '.kibana-event-log*';

export interface SeedExecutionHistoryEventParams {
  /** Value written to `@timestamp`, which the `from` / `to` filters bound. */
  timestamp: string;
  /** Stored `event.action`, which the `outcomes` filter maps onto. */
  action: ActionPolicyEventAction;
  policyId: string;
  /** Alert id tagging the event, so a test can scope the listing with `alert_ids`. */
  alertId: string;
  spaceId?: string;
}

/**
 * Test-time writer for the action policy dispatch events the execution
 * history API reads from the event log. Lets a test pin `@timestamp` and
 * `event.action`, which a real dispatcher run does not control.
 */
export interface ExecutionHistoryEventsService {
  seed: (events: SeedExecutionHistoryEventParams[]) => Promise<void>;
  /** Removes seeded dispatch events tagged with any of `alertIds`. */
  cleanUp: (alertIds: string[]) => Promise<void>;
}

const buildDispatchEvent = ({
  timestamp,
  action,
  policyId,
  alertId,
  spaceId = 'default',
}: SeedExecutionHistoryEventParams): IEvent => ({
  '@timestamp': timestamp,
  event: {
    provider: ACTION_POLICY_EVENT_PROVIDER,
    action,
    outcome: action === 'dispatch_failed' ? 'failure' : 'success',
  },
  kibana: {
    saved_objects: [
      {
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        id: policyId,
        rel: SAVED_OBJECT_REL_PRIMARY,
        ...(spaceId === 'default' ? {} : { namespace: spaceId }),
      },
    ],
    space_ids: [spaceId],
    alerting_v2: {
      dispatcher: {
        alert_count: 1,
        alert_ids: [alertId],
      },
    },
  },
});

export const getExecutionHistoryEventsService = ({
  log,
  esClient,
}: {
  log: ScoutLogger;
  esClient: EsClient;
}): ExecutionHistoryEventsService => {
  const seed: ExecutionHistoryEventsService['seed'] = (events) =>
    measurePerformanceAsync(log, 'executionHistoryEvents.seed', async () => {
      if (events.length === 0) return;
      const response = await esClient.bulk({
        operations: events.flatMap((event) => [
          { create: { _index: EVENT_LOG_DATA_STREAM } },
          buildDispatchEvent(event),
        ]),
        refresh: true,
      });
      if (response.errors) {
        const failed = response.items.filter((item) => item.create?.error);
        throw new Error(`Failed to seed execution history events: ${JSON.stringify(failed)}`);
      }
    });

  const cleanUp: ExecutionHistoryEventsService['cleanUp'] = (alertIds) =>
    measurePerformanceAsync(log, 'executionHistoryEvents.cleanUp', async () => {
      if (alertIds.length === 0) return;
      await esClient.deleteByQuery(
        {
          index: EVENT_LOG_INDEX_PATTERN,
          query: {
            bool: {
              filter: [
                { term: { 'event.provider': ACTION_POLICY_EVENT_PROVIDER } },
                { terms: { 'kibana.alerting_v2.dispatcher.alert_ids': alertIds } },
              ],
            },
          },
          refresh: true,
          wait_for_completion: true,
          conflicts: 'proceed',
        },
        { ignore: [404] }
      );
    });

  return { seed, cleanUp };
};
