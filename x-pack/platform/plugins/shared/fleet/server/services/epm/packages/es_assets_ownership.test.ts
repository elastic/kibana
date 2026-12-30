/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  elasticsearchServiceMock,
  loggingSystemMock,
  savedObjectsClientMock,
} from '@kbn/core/server/mocks';

import { ElasticsearchAssetType } from '../../../types';
import type { EsAssetReference } from '../../../../common/types';

import { filterEsAssetsOwnedByOtherPackages } from './es_assets_ownership';

const indexTemplate = { id: 'metrics-aws.ec2', type: ElasticsearchAssetType.indexTemplate };
const componentTemplate = {
  id: 'metrics-aws.ec2@package',
  type: ElasticsearchAssetType.componentTemplate,
};
const pipeline = { id: 'metrics-aws.ec2-1.0.0', type: ElasticsearchAssetType.ingestPipeline };
const ilmPolicy = { id: 'metrics-aws.ec2', type: ElasticsearchAssetType.ilmPolicy };

const notFound = Object.assign(new Error('not found'), { meta: { statusCode: 404 } });

describe('filterEsAssetsOwnedByOtherPackages', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createInternalClient>;
  let savedObjectsClient: ReturnType<typeof savedObjectsClientMock.create>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;

  const mockInstallations = (
    installations: Array<{ name: string; installed_es: EsAssetReference[] }>
  ) => {
    savedObjectsClient.find.mockResolvedValue({
      saved_objects: installations.map((attributes) => ({
        id: attributes.name,
        type: 'epm-packages',
        references: [],
        score: 0,
        attributes,
      })),
      total: installations.length,
      per_page: 1000,
      page: 1,
    });
  };

  const mockMetaPackageName = (packageName: string | undefined) => {
    const _meta = packageName ? { managed_by: 'fleet', package: { name: packageName } } : {};
    esClient.indices.getIndexTemplate.mockResolvedValue({
      index_templates: [
        {
          name: indexTemplate.id,
          index_template: { index_patterns: ['metrics-aws.ec2-*'], composed_of: [], _meta },
        },
      ],
    });
    esClient.cluster.getComponentTemplate.mockResolvedValue({
      component_templates: [
        {
          name: componentTemplate.id,
          component_template: { template: {}, _meta },
        },
      ],
    });
    esClient.ingest.getPipeline.mockResolvedValue({ [pipeline.id]: { _meta } });
  };

  const run = (assets: EsAssetReference[]) =>
    filterEsAssetsOwnedByOtherPackages({
      assets,
      pkgName: 'aws_cloudwatch_input_otel',
      savedObjectsClient,
      esClient,
      logger,
    });

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createInternalClient();
    savedObjectsClient = savedObjectsClientMock.create();
    logger = loggingSystemMock.createLogger();
  });

  it('keeps the assets that are only recorded and created by the package', async () => {
    mockInstallations([
      {
        name: 'aws_cloudwatch_input_otel',
        installed_es: [indexTemplate, componentTemplate, pipeline],
      },
      { name: 'other', installed_es: [{ id: 'logs-other', type: indexTemplate.type }] },
    ]);
    mockMetaPackageName('aws_cloudwatch_input_otel');

    await expect(run([indexTemplate, componentTemplate, pipeline])).resolves.toEqual([
      indexTemplate,
      componentTemplate,
      pipeline,
    ]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('removes the assets that another installed package also records', async () => {
    mockInstallations([
      { name: 'aws_otel', installed_es: [indexTemplate, componentTemplate, pipeline] },
    ]);
    mockMetaPackageName('aws_cloudwatch_input_otel');

    await expect(run([indexTemplate, componentTemplate, pipeline, ilmPolicy])).resolves.toEqual([
      ilmPolicy,
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'Not deleting index_template metrics-aws.ec2 of package aws_cloudwatch_input_otel: it is also installed by aws_otel. It was last written by aws_cloudwatch_input_otel; reinstall aws_otel'
      )
    );
  });

  it('removes the assets whose _meta names another package', async () => {
    mockInstallations([]);
    mockMetaPackageName('aws_otel');

    await expect(run([indexTemplate, componentTemplate, pipeline])).resolves.toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      'Not deleting component_template metrics-aws.ec2@package of package aws_cloudwatch_input_otel: it was created by package aws_otel'
    );
  });

  it('keeps the assets without a package in their _meta when no other package records them', async () => {
    mockInstallations([]);
    mockMetaPackageName(undefined);

    await expect(run([indexTemplate, componentTemplate, pipeline])).resolves.toEqual([
      indexTemplate,
      componentTemplate,
      pipeline,
    ]);
  });

  it('keeps the assets that no longer exist', async () => {
    mockInstallations([]);
    esClient.indices.getIndexTemplate.mockRejectedValue(notFound);
    esClient.cluster.getComponentTemplate.mockRejectedValue(notFound);
    esClient.ingest.getPipeline.mockRejectedValue(notFound);

    await expect(run([indexTemplate, componentTemplate, pipeline])).resolves.toEqual([
      indexTemplate,
      componentTemplate,
      pipeline,
    ]);
  });

  it('decides on the other installed packages only when the _meta cannot be read', async () => {
    mockInstallations([{ name: 'aws_otel', installed_es: [componentTemplate] }]);
    esClient.indices.getIndexTemplate.mockRejectedValue(new Error('boom'));
    esClient.cluster.getComponentTemplate.mockRejectedValue(new Error('boom'));
    esClient.ingest.getPipeline.mockRejectedValue(new Error('boom'));

    await expect(run([indexTemplate, componentTemplate, pipeline])).resolves.toEqual([
      indexTemplate,
      pipeline,
    ]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Could not read the _meta'));
  });

  it('deletes none of the shareable assets when the other packages cannot be looked up', async () => {
    savedObjectsClient.find.mockRejectedValue(new Error('boom'));

    await expect(run([indexTemplate, componentTemplate, pipeline, ilmPolicy])).resolves.toEqual([
      ilmPolicy,
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('could not check which other packages use them: boom')
    );
    expect(esClient.indices.getIndexTemplate).not.toHaveBeenCalled();
  });

  it('does not look anything up when there are no shareable assets', async () => {
    await expect(run([ilmPolicy])).resolves.toEqual([ilmPolicy]);
    expect(savedObjectsClient.find).not.toHaveBeenCalled();
  });
});
