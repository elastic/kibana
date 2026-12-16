/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SearchRequest } from '@elastic/elasticsearch/lib/api/types';
import { EVENT_LOG_ACTIONS, EVENT_LOG_PROVIDER } from '@kbn/task-manager-plugin/server/constants';
import { ALERT_DELETION_TASK_TYPE } from '../../../tasks/alert_deletion/constants';

/**
 * Latest `task-run` event of the alert deletion task in a space. Runs that stopped before
 * reporting (for example while waiting for another cleanup in the space) carry no
 * `alert_deletion` data, so the space filter skips them.
 */
export const buildLatestAlertDeletionRunQuery = (spaceId: string): SearchRequest => ({
  query: {
    bool: {
      filter: [
        { term: { 'event.provider': EVENT_LOG_PROVIDER } },
        { term: { 'event.action': EVENT_LOG_ACTIONS.taskRun } },
        { term: { 'kibana.task.type': ALERT_DELETION_TASK_TYPE } },
        { term: { 'kibana.task.data.alert_deletion.space_id': spaceId } },
      ],
    },
  },
  sort: [{ '@timestamp': { order: 'desc' } }],
  size: 1,
  _source: ['@timestamp', 'kibana.task.data.alert_deletion'],
});
