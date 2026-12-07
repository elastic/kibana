/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { savedObjectsClientMock, elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';

import { prepareToInstallPipelines } from '../elasticsearch/ingest_pipeline';
import { prepareToInstallTemplates } from '../elasticsearch/template/install';

import { installIndexTemplatesAndPipelines } from './install_index_template_pipeline';
import { optimisticallyAddEsAssetReferences, updateEsAssetReferences } from './es_assets_reference';

jest.mock('../elasticsearch/ingest_pipeline');
jest.mock('../elasticsearch/template/install');
jest.mock('./es_assets_reference');
jest.mock('./utils', () => ({
  withPackageSpan: (_name: string, fn: () => Promise<unknown>) => fn(),
}));

describe('installIndexTemplatesAndPipelines', () => {
  const order: string[] = [];
  const staleRefs = [
    { id: 'logs-nginx.access', type: 'index_template' },
    { id: 'logs-nginx.access@package', type: 'component_template' },
  ];
  let removeLegacyAssets: jest.Mock;
  let install: jest.Mock;

  const run = (onlyForDataStreams?: any[]) =>
    installIndexTemplatesAndPipelines({
      packageInstallContext: { packageInfo: { name: 'nginx_otel_input' } } as any,
      esReferences: [],
      savedObjectsClient: savedObjectsClientMock.create(),
      esClient: elasticsearchServiceMock.createElasticsearchClient(),
      logger: loggerMock.create(),
      onlyForDataStreams,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    order.length = 0;
    removeLegacyAssets = jest.fn(async () => {
      order.push('removeLegacyAssets');
      return staleRefs;
    });
    install = jest.fn(async () => {
      order.push('install');
      return [];
    });
    jest.mocked(prepareToInstallTemplates).mockResolvedValue({
      assetsToAdd: [{ id: 'logs-nginx.access.otel', type: 'index_template' }],
      assetsToRemove: [],
      removeLegacyAssets,
      install,
    } as any);
    jest.mocked(prepareToInstallPipelines).mockReturnValue({
      assetsToAdd: [],
      install: jest.fn(async () => {}),
    } as any);
    jest.mocked(updateEsAssetReferences).mockResolvedValue([]);
    jest.mocked(optimisticallyAddEsAssetReferences).mockResolvedValue([]);
  });

  it('removes legacy templates before installing the suffixed ones', async () => {
    await run();

    expect(order).toEqual(['removeLegacyAssets', 'install']);
  });

  it('drops the removed legacy refs from installed_es on the input package path', async () => {
    await run([{ type: 'logs', dataset: 'nginx.access' }]);

    expect(optimisticallyAddEsAssetReferences).toHaveBeenCalledWith(
      expect.anything(),
      'nginx_otel_input',
      [{ id: 'logs-nginx.access.otel', type: 'index_template' }],
      undefined,
      staleRefs
    );
  });

  it('does not touch refs through the optimistic path for a full install', async () => {
    await run();

    expect(optimisticallyAddEsAssetReferences).not.toHaveBeenCalled();
    expect(updateEsAssetReferences).toHaveBeenCalled();
  });
});
