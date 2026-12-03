/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { collectConnectorStats } from './collect_connector_stats';
import { createConnectorTelemetry } from './connector_telemetry';

jest.mock('./collect_connector_stats');

describe('createConnectorTelemetry', () => {
  const collectStats = jest.mocked(collectConnectorStats);
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const logger = loggingSystemMock.createLogger();

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('fetches connector telemetry through the supplied Elasticsearch client', async () => {
    const connectorStats = { id: '1', isDeleted: false };
    collectStats.mockResolvedValue([connectorStats]);

    await expect(createConnectorTelemetry(logger).fetch({ esClient })).resolves.toEqual({
      connectors: [connectorStats],
    });
    expect(collectStats).toHaveBeenCalledWith(esClient);
  });

  it('logs collection failures and returns an empty connector list', async () => {
    collectStats.mockRejectedValue(new Error('unavailable'));

    await expect(createConnectorTelemetry(logger).fetch({ esClient })).resolves.toEqual({
      connectors: [],
    });
    expect(logger.error).toHaveBeenCalledWith(
      "Couldn't fetch telemetry due to error: Error: unavailable"
    );
  });
});
