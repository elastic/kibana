/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, SavedObjectsClientContract } from '@kbn/core/server';
import type { DataViewsServerPluginStart } from '@kbn/data-views-plugin/server';
import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';

const DATA_VIEW_NAME = 'Alerting v2 rule events';
const TIME_FIELD = '@timestamp';

/**
 * Data view saved objects are multi-namespace, so IDs are global: each space needs its own ID,
 * as for the annotation group.
 */
export const getRuleEventsDataViewId = (spaceId: string): string =>
  `alerting-v2-rule-events-managed-${spaceId}`;

const isMissingError = (error: unknown): boolean => {
  const status =
    (error as { statusCode?: number })?.statusCode ??
    (error as { meta?: { statusCode?: number } })?.meta?.statusCode;
  return status === 404 || /not\s+found/i.test(error instanceof Error ? error.message : '');
};

const isAlreadyExistsError = (error: unknown): boolean =>
  (error as { name?: string })?.name === 'DuplicateDataViewError' ||
  (error as { statusCode?: number })?.statusCode === 409;

/**
 * Makes sure the managed, hidden-index data view over `.rule-events` exists in the space and
 * returns its ID. Existing views are left as they are. Same approach as the workflows
 * execution data views: managed, `allowHidden` for the hidden data stream, fields not fetched.
 */
export const ensureRuleEventsDataView = async ({
  dataViews,
  savedObjectsClient,
  esClient,
  spaceId,
}: {
  dataViews: DataViewsServerPluginStart;
  savedObjectsClient: SavedObjectsClientContract;
  esClient: ElasticsearchClient;
  spaceId: string;
}): Promise<string> => {
  const id = getRuleEventsDataViewId(spaceId);
  const service = await dataViews.dataViewsServiceFactory(
    savedObjectsClient,
    esClient,
    undefined,
    true // byPassCapabilities: the task has no user request
  );

  try {
    await service.get(id);
    return id;
  } catch (error) {
    if (!isMissingError(error)) {
      throw error;
    }
  }

  try {
    const dataView = await service.create(
      {
        id,
        title: ALERT_EVENTS_DATA_STREAM,
        name: DATA_VIEW_NAME,
        timeFieldName: TIME_FIELD,
        allowNoIndex: true,
        allowHidden: true,
        managed: true,
        namespaces: [spaceId],
      },
      true // skipFetchFields
    );
    await service.createSavedObject(dataView, false);
  } catch (error) {
    // Another pod or run created it first.
    if (!isAlreadyExistsError(error)) {
      throw error;
    }
  }

  return id;
};
