/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { tags, upgradeTest } from '../../../../..';
import { expect } from '../../../../../api';
import {
  DATA_VIEW_NAME,
  DATA_VIEW_TITLE,
  DOCUMENT_COUNT,
  INDEX_NAME,
  type DataViewResponse,
} from './constants';

upgradeTest.describe('Data view upgrade scenario: verify', { tag: tags.stateful.classic }, () => {
  upgradeTest(
    'the data view and its documents are still there',
    async ({ esClient, kbnClient, upgrade }) => {
      const { dataViewId } = upgrade.loadRecord<{ dataViewId: string }>();

      const { data, status } = await kbnClient.request<DataViewResponse>({
        method: 'GET',
        path: `/s/${upgrade.spaceId}/api/data_views/data_view/${dataViewId}`,
      });
      expect(status).toBe(200);
      expect(data.data_view.title).toBe(DATA_VIEW_TITLE);
      expect(data.data_view.name).toBe(DATA_VIEW_NAME);

      const { count } = await esClient.count({ index: INDEX_NAME });
      expect(count).toBe(DOCUMENT_COUNT);
    }
  );

  upgradeTest(
    'the data view did not leak into the default space',
    async ({ kbnClient, upgrade }) => {
      const { dataViewId } = upgrade.loadRecord<{ dataViewId: string }>();

      const { status } = await kbnClient.request({
        method: 'GET',
        path: `/api/data_views/data_view/${dataViewId}`,
        ignoreErrors: [404],
      });
      expect(status).toBe(404);
    }
  );
});
