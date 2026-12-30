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

upgradeTest.describe('Data view upgrade scenario: prepare', { tag: tags.stateful.classic }, () => {
  upgradeTest(
    'creates documents and a data view over them',
    async ({ esClient, kbnClient, upgrade }) => {
      await esClient.bulk({
        refresh: true,
        operations: Array.from({ length: DOCUMENT_COUNT }, (_, position) => [
          { index: { _index: INDEX_NAME, _id: String(position) } },
          { position, '@timestamp': '2026-01-01T00:00:00.000Z' },
        ]).flat(),
      });

      const { data, status } = await kbnClient.request<DataViewResponse>({
        method: 'POST',
        path: `/s/${upgrade.spaceId}/api/data_views/data_view`,
        body: {
          data_view: { title: DATA_VIEW_TITLE, name: DATA_VIEW_NAME, timeFieldName: '@timestamp' },
        },
      });
      expect(status).toBe(200);

      upgrade.saveRecord({ dataViewId: data.data_view.id });
    }
  );
});
