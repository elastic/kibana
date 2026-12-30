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

const PKG_NAME = 'aws_cloudwatch_input_otel';

const indexTemplate = { id: 'metrics-aws.ec2', type: ElasticsearchAssetType.indexTemplate };
const componentTemplate = {
  id: 'metrics-aws.ec2@package',
  type: ElasticsearchAssetType.componentTemplate,
};
const pipeline = { id: 'metrics-aws.ec2-1.0.0', type: ElasticsearchAssetType.ingestPipeline };
const subPipeline = {
  id: 'metrics-aws.ec2-1.0.0-routing',
  type: ElasticsearchAssetType.ingestPipeline,
};
const otherPipeline = {
  id: 'metrics-aws.s3-1.0.0',
  type: ElasticsearchAssetType.ingestPipeline,
};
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

  // Mocks the assets as written by the given package, with the component template pointing to
  // the package's pipeline.
  const mockAssetsWrittenBy = (packageName: string | undefined) => {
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
          component_template: {
            template: { settings: { index: { default_pipeline: pipeline.id } } },
            _meta,
          },
        },
      ],
    });
    esClient.ingest.getPipeline.mockImplementation(async (params) => {
      const { id } = params as { id: string };
      return { [id]: { _meta } };
    });
  };

  const run = (assets: EsAssetReference[]) =>
    filterEsAssetsOwnedByOtherPackages({
      assets,
      pkgName: PKG_NAME,
      savedObjectsClient,
      esClient,
      logger,
    });

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createInternalClient();
    savedObjectsClient = savedObjectsClientMock.create();
    logger = loggingSystemMock.createLogger();
  });

  it('deletes the assets that only the package records and that it created', async () => {
    mockInstallations([
      { name: PKG_NAME, installed_es: [indexTemplate, componentTemplate, pipeline] },
      { name: 'other', installed_es: [{ id: 'logs-other', type: indexTemplate.type }] },
    ]);
    mockAssetsWrittenBy(PKG_NAME);

    await expect(run([indexTemplate, componentTemplate, pipeline])).resolves.toEqual([
      indexTemplate,
      componentTemplate,
      pipeline,
    ]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('does not delete the assets that another installed package also records', async () => {
    mockInstallations([
      { name: 'aws_otel', installed_es: [indexTemplate, componentTemplate, pipeline] },
    ]);
    mockAssetsWrittenBy(PKG_NAME);

    await expect(run([indexTemplate, componentTemplate, pipeline, ilmPolicy])).resolves.toEqual([
      ilmPolicy,
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        `Not deleting index_template metrics-aws.ec2 of package ${PKG_NAME}: it is also installed by aws_otel. It was last written by ${PKG_NAME}; reinstall aws_otel`
      )
    );
  });

  it('does not delete the assets whose _meta names another installed package', async () => {
    mockInstallations([{ name: 'aws_otel', installed_es: [] }]);
    mockAssetsWrittenBy('aws_otel');

    await expect(run([indexTemplate, componentTemplate, pipeline])).resolves.toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      `Not deleting component_template metrics-aws.ec2@package of package ${PKG_NAME}: it was created by package aws_otel`
    );
  });

  it('deletes the assets whose _meta names a package that is no longer installed', async () => {
    mockInstallations([]);
    mockAssetsWrittenBy('aws_otel');

    await expect(run([indexTemplate, componentTemplate, pipeline])).resolves.toEqual([
      indexTemplate,
      componentTemplate,
      pipeline,
    ]);
  });

  it('does not delete the pipelines a template another package uses points to', async () => {
    // aws_otel records the templates, but with its own pipeline version, so the pipeline the
    // component template points to is only recorded by the package being removed.
    mockInstallations([
      {
        name: 'aws_otel',
        installed_es: [
          indexTemplate,
          componentTemplate,
          { id: 'metrics-aws.ec2-0.1.0', type: ElasticsearchAssetType.ingestPipeline },
        ],
      },
    ]);
    mockAssetsWrittenBy(PKG_NAME);

    await expect(
      run([indexTemplate, componentTemplate, pipeline, subPipeline, otherPipeline])
    ).resolves.toEqual([otherPipeline]);
    expect(logger.warn).toHaveBeenCalledWith(
      `Not deleting ingest_pipeline metrics-aws.ec2-1.0.0 of package ${PKG_NAME}: a template another package uses points to it`
    );
  });

  it('deletes the assets without a package in their _meta when no other package records them', async () => {
    mockInstallations([]);
    mockAssetsWrittenBy(undefined);

    await expect(run([indexTemplate, componentTemplate, pipeline])).resolves.toEqual([
      indexTemplate,
      componentTemplate,
      pipeline,
    ]);
  });

  it('deletes the assets that no longer exist', async () => {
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

  it('decides on the other installed packages only when the assets cannot be read', async () => {
    mockInstallations([{ name: 'aws_otel', installed_es: [indexTemplate] }]);
    esClient.indices.getIndexTemplate.mockRejectedValue(new Error('boom'));
    esClient.cluster.getComponentTemplate.mockRejectedValue(new Error('boom'));
    esClient.ingest.getPipeline.mockRejectedValue(new Error('boom'));

    // The pipelines the kept template points to are unknown, so none is deleted.
    await expect(run([indexTemplate, componentTemplate, pipeline])).resolves.toEqual([
      componentTemplate,
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('deciding on the other installed packages only')
    );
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
