/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { coreMock } from '@kbn/core/public/mocks';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import { fieldFormatsServiceMock } from '@kbn/field-formats-plugin/public/mocks';
import type { IDslSearchResult } from '@kbn/search-types';
import { uiActionsPluginMock } from '@kbn/ui-actions-plugin/public/mocks';

import { setAutocompleteSettings, setKibanaServices } from './kibana_services';

export const emptyDslResponse: IDslSearchResult = {
  rawResponse: {
    took: 1,
    timed_out: false,
    _shards: { total: 1, successful: 1, failed: 0 },
    hits: { hits: [] },
  },
};

export const setStubKibanaServices = () => {
  setAutocompleteSettings({ timeout: 1000, terminateAfter: 100000 });
  setKibanaServices(coreMock.createStart(), {
    data: dataPluginMock.createStartContract(),
    dataViews: dataViewPluginMocks.createStartContract(),
    fieldFormats: fieldFormatsServiceMock.createStartContract(),
    uiActions: uiActionsPluginMock.createStartContract(),
  });
};
