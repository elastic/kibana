/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { APMEventClient } from '@kbn/apm-data-access-plugin/server';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-internal/mocks';
import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import { uiSettingsServiceMock } from '@kbn/core-ui-settings-server/mocks';
import { UI_SETTINGS } from '@kbn/data-service';
import type { ApmIndices } from './create_apm_event_client';
import { createApmEventClient } from './create_apm_event_client';

jest.mock('@kbn/apm-data-access-plugin/server', () => ({ APMEventClient: jest.fn() }));

const INDICES: ApmIndices = {
  transaction: 'traces-apm*',
  span: 'traces-apm*',
  error: 'logs-apm.error-*',
  metric: 'metrics-apm*',
  onboarding: 'apm-*',
  sourcemap: 'apm-*',
};

const setup = (includeFrozen: boolean) => {
  const uiSettingsClient = uiSettingsServiceMock.createClient();
  uiSettingsClient.get.mockResolvedValue(includeFrozen);
  return {
    indices: INDICES,
    esClient: elasticsearchServiceMock.createElasticsearchClient(),
    uiSettingsClient,
    request: httpServerMock.createKibanaRequest(),
  };
};

describe('createApmEventClient', () => {
  beforeEach(() => jest.clearAllMocks());

  it('searches the given APM indices as the current user', async () => {
    const params = setup(false);

    await createApmEventClient(params);

    expect(APMEventClient).toHaveBeenCalledWith({
      indices: INDICES,
      options: { includeFrozen: false },
      debug: false,
      esClient: params.esClient,
      request: params.request,
    });
  });

  it('includes the frozen tier when the advanced setting is on', async () => {
    const params = setup(true);

    await createApmEventClient(params);

    expect(params.uiSettingsClient.get).toHaveBeenCalledWith(UI_SETTINGS.SEARCH_INCLUDE_FROZEN);
    expect(APMEventClient).toHaveBeenCalledWith(
      expect.objectContaining({ options: { includeFrozen: true } })
    );
  });
});
