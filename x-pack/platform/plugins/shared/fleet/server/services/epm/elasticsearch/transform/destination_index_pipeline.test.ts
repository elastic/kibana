/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';

import { repairDestinationIndexDefaultPipeline } from './destination_index_pipeline';

describe('repairDestinationIndexDefaultPipeline', () => {
  const index = 'logs-my_package.latest-default-1';

  let esClient: ReturnType<typeof elasticsearchClientMock.createElasticsearchClient>;

  const mockDefaultPipeline = (value: string) =>
    esClient.indices.getSettings.mockResolvedValue({
      [index]: { settings: { 'index.default_pipeline': value } },
    });

  const repair = (pipeline?: string) =>
    repairDestinationIndexDefaultPipeline({
      esClient,
      logger: loggerMock.create(),
      index,
      pipeline,
    });

  beforeEach(() => {
    esClient = elasticsearchClientMock.createElasticsearchClient();
  });

  it('removes an empty default pipeline when the transform has no destination pipeline', async () => {
    mockDefaultPipeline('');

    await repair();

    expect(esClient.indices.putSettings).toHaveBeenCalledWith({
      index,
      settings: { 'index.default_pipeline': null },
    });
  });

  it("restores the transform's destination pipeline over an empty default pipeline", async () => {
    mockDefaultPipeline('');

    await repair('my-pipeline');

    expect(esClient.indices.putSettings).toHaveBeenCalledWith({
      index,
      settings: { 'index.default_pipeline': 'my-pipeline' },
    });
  });

  it('leaves a non-empty default pipeline alone', async () => {
    mockDefaultPipeline('someone-elses-pipeline');

    await repair('my-pipeline');

    expect(esClient.indices.putSettings).not.toHaveBeenCalled();
  });

  it('does nothing when the index has no default pipeline', async () => {
    esClient.indices.getSettings.mockResolvedValue({ [index]: { settings: {} } });

    await repair();

    expect(esClient.indices.putSettings).not.toHaveBeenCalled();
  });

  it('does nothing when the index does not exist', async () => {
    esClient.indices.getSettings.mockResolvedValue({
      error: { type: 'index_not_found_exception' },
      status: 404,
    } as never);

    await repair();

    expect(esClient.indices.getSettings).toHaveBeenCalledWith(expect.objectContaining({ index }), {
      ignore: [404],
    });
    expect(esClient.indices.putSettings).not.toHaveBeenCalled();
  });

  it('only matches the exact index name, not other indices the name expands to', async () => {
    esClient.indices.getSettings.mockResolvedValue({
      'other-index': { settings: { 'index.default_pipeline': '' } },
    });

    await repairDestinationIndexDefaultPipeline({
      esClient,
      logger: loggerMock.create(),
      index: 'other-*',
    });

    expect(esClient.indices.putSettings).not.toHaveBeenCalled();
  });

  it('does not throw when Elasticsearch refuses the update', async () => {
    mockDefaultPipeline('');
    esClient.indices.putSettings.mockRejectedValue(new Error('security_exception'));

    await expect(repair()).resolves.toBeUndefined();
  });
});
