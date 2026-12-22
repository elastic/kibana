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

import type { PackageInstallContext } from '../../../../common/types';
import { createArchiveIteratorFromMap } from '../archive/archive_iterator';
import { prepareToInstallPipelines } from '../elasticsearch/ingest_pipeline';
import { prepareToInstallTemplates } from '../elasticsearch/template/install';

import { installIndexTemplatesAndPipelines } from './install_index_template_pipeline';

jest.mock('../elasticsearch/ingest_pipeline', () => ({ prepareToInstallPipelines: jest.fn() }));
jest.mock('../elasticsearch/template/install', () => ({ prepareToInstallTemplates: jest.fn() }));
jest.mock('./es_assets_reference', () => ({ updateEsAssetReferences: jest.fn() }));

it.each([
  ['default', 'logsdb_columnar'],
  ['opt_in', undefined],
] as const)(
  'passes the resolved %s mode to template preparation on a new install',
  async (readiness, mode) => {
    const packageInstallContext: PackageInstallContext = {
      paths: [],
      archiveIterator: createArchiveIteratorFromMap(new Map()),
      packageInfo: {
        name: 'pkg',
        version: '1.0.0',
        title: 'Package',
        owner: { github: 'elastic/fleet' },
        type: 'integration',
        elasticsearch: { logsdb_columnar: readiness },
        data_streams: [
          {
            type: 'logs',
            dataset: 'pkg.access',
            package: 'pkg',
            path: 'access',
            title: 'Access',
            release: 'ga',
          },
          {
            type: 'metrics',
            dataset: 'pkg.stats',
            package: 'pkg',
            path: 'stats',
            title: 'Stats',
            release: 'ga',
          },
        ],
      },
    };
    jest.mocked(prepareToInstallPipelines).mockReturnValue({ assetsToAdd: [], install: jest.fn() });
    jest.mocked(prepareToInstallTemplates).mockResolvedValue({
      assetsToAdd: [],
      assetsToRemove: [],
      install: jest.fn(),
    });
    await installIndexTemplatesAndPipelines({
      packageInstallContext,
      esReferences: [],
      savedObjectsClient: savedObjectsClientMock.create(),
      esClient: elasticsearchServiceMock.createElasticsearchClient(),
      logger: loggingSystemMock.createLogger(),
    });
    expect(prepareToInstallTemplates).toHaveBeenLastCalledWith(
      packageInstallContext,
      [],
      [],
      undefined,
      new Map([['logs-pkg.access', mode]])
    );
  }
);
