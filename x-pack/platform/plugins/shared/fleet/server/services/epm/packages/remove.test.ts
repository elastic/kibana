/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';

import { ElasticsearchAssetType, PACKAGES_SAVED_OBJECT_TYPE } from '../../../../common';

import { packagePolicyService } from '../..';
import { auditLoggingService } from '../../audit_logging';
import { deleteTransforms } from '../elasticsearch/transform/remove';
import { deleteIlms } from '../elasticsearch/datastream_ilm/remove';

import {
  deleteESAsset,
  deleteESAssets,
  deletePrerequisiteAssets,
  removeInstallation,
} from './remove';

jest.mock('../..', () => {
  return {
    appContextService: {
      getLogger: jest.fn().mockReturnValue({
        info: jest.fn(),
        error: jest.fn(),
        warn: jest.fn(),
      }),
      getInternalUserSOClientWithoutSpaceExtension: jest.fn(),
    },
    packagePolicyService: {
      list: jest.fn().mockImplementation((soClient, params) => {
        if (params.kuery.includes('system'))
          return Promise.resolve({ total: 1, items: [{ id: 'system-1', agents: 1 }] });
        else
          return Promise.resolve({
            total: 2,
            items: [{ id: 'elastic_agent-1' }, { id: 'elastic_agent-2' }],
          });
      }),
      delete: jest.fn(),
    },
  };
});
jest.mock('../../audit_logging');
jest.mock('../elasticsearch/datastream_ilm/remove');

jest.mock('../elasticsearch/transform/remove', () => ({
  deleteTransforms: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../package_policies/populate_package_policy_assigned_agents_count');

const mockedAuditLoggingService = auditLoggingService as jest.Mocked<typeof auditLoggingService>;
const mockPackagePolicyService = packagePolicyService as jest.Mocked<typeof packagePolicyService>;

describe('removeInstallation', () => {
  let soClientMock: any;
  const esClientMock = {} as any;
  beforeEach(() => {
    soClientMock = {
      get: jest.fn().mockResolvedValue({ attributes: { installed_kibana: [], installed_es: [] } }),
      delete: jest.fn(),
      find: jest.fn().mockResolvedValue({ saved_objects: [] }),
      bulkResolve: jest.fn().mockResolvedValue({ resolved_objects: [] }),
    } as any;
  });
  it('should remove package policies when force', async () => {
    await removeInstallation({
      savedObjectsClient: soClientMock,
      pkgName: 'system',
      pkgVersion: '1.0.0',
      esClient: esClientMock,
      force: true,
    });
    expect(mockPackagePolicyService.delete).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      ['system-1'],
      { force: true }
    );
  });

  it('should throw when trying to remove package with package policies when not force', async () => {
    await expect(
      removeInstallation({
        savedObjectsClient: soClientMock,
        pkgName: 'system',
        pkgVersion: '1.0.0',
        esClient: esClientMock,
        force: false,
      })
    ).rejects.toThrowError(
      `Unable to remove package with existing package policy(s) in use by agent(s)`
    );
  });

  it('should remove package policies when not used by agents', async () => {
    await removeInstallation({
      savedObjectsClient: soClientMock,
      pkgName: 'elastic_agent',
      pkgVersion: '1.0.0',
      esClient: esClientMock,
      force: false,
    });
    expect(mockPackagePolicyService.delete).toHaveBeenCalledTimes(2);
  });

  it('should call audit logger', async () => {
    await removeInstallation({
      savedObjectsClient: soClientMock,
      pkgName: 'system',
      pkgVersion: '1.0.0',
      esClient: esClientMock,
      force: true,
    });

    expect(mockedAuditLoggingService.writeCustomSoAuditLog).toHaveBeenCalledWith({
      action: 'delete',
      id: 'system',
      savedObjectType: PACKAGES_SAVED_OBJECT_TYPE,
    });
  });
});

describe('deleteESAsset', () => {
  it('should not delete @custom components template', async () => {
    const esClient = elasticsearchServiceMock.createInternalClient();
    await Promise.all(
      deleteESAssets(
        [
          {
            id: 'logs@custom',
            type: ElasticsearchAssetType.componentTemplate,
          },
        ],
        esClient,
        'my_package'
      )
    );

    expect(esClient.cluster.deleteComponentTemplate).not.toBeCalled();
  });

  it('should delete @package components template', async () => {
    const esClient = elasticsearchServiceMock.createInternalClient();
    await Promise.all(
      deleteESAssets(
        [
          {
            id: 'logs-nginx.access@package',
            type: ElasticsearchAssetType.componentTemplate,
          },
        ],
        esClient,
        'my_package'
      )
    );

    expect(esClient.cluster.deleteComponentTemplate).toBeCalledWith(
      { name: 'logs-nginx.access@package' },
      expect.anything()
    );
  });

  describe('ILM policies are deleted on behalf of a package', () => {
    beforeEach(() => {
      jest.mocked(deleteIlms).mockClear();
    });

    it.each([
      ElasticsearchAssetType.ilmPolicy,
      ElasticsearchAssetType.dataStreamIlmPolicy,
    ] as const)('passes the package name when deleting a %s', async (type) => {
      const esClient = elasticsearchServiceMock.createInternalClient();

      await deleteESAsset({ id: 'policy-1', type }, esClient, 'my_package');

      expect(deleteIlms).toHaveBeenCalledWith(esClient, ['policy-1'], 'my_package');
    });

    it.each([
      ElasticsearchAssetType.ilmPolicy,
      ElasticsearchAssetType.dataStreamIlmPolicy,
    ] as const)('refuses to delete a %s without the name of the package', async (type) => {
      const esClient = elasticsearchServiceMock.createInternalClient();

      await expect(deleteESAsset({ id: 'policy-1', type }, esClient)).rejects.toThrow(
        `Cannot delete ${type} policy-1 without the name of its package`
      );
      expect(deleteIlms).not.toHaveBeenCalled();
    });

    it('deleteESAssets passes the package name on to every asset', async () => {
      const esClient = elasticsearchServiceMock.createInternalClient();

      await Promise.all(
        deleteESAssets(
          [
            { id: 'policy-1', type: ElasticsearchAssetType.ilmPolicy },
            { id: 'ds-policy', type: ElasticsearchAssetType.dataStreamIlmPolicy },
          ],
          esClient,
          'my_package'
        )
      );

      expect(deleteIlms).toHaveBeenCalledWith(esClient, ['policy-1'], 'my_package');
      expect(deleteIlms).toHaveBeenCalledWith(esClient, ['ds-policy'], 'my_package');
    });

    it('does not need the package name for assets that are not ILM policies', async () => {
      const esClient = elasticsearchServiceMock.createInternalClient();

      await deleteESAsset(
        { id: 'pipeline-1', type: ElasticsearchAssetType.ingestPipeline },
        esClient
      );
      expect(deleteIlms).not.toHaveBeenCalled();
    });
  });
});

describe('deletePrerequisiteAssets - transform destination indices', () => {
  const transformAssets = [
    { id: 'logs-my_package.probe-default-1.0.0', type: ElasticsearchAssetType.transform },
  ];

  beforeEach(() => {
    jest.mocked(deleteTransforms).mockClear();
  });

  const run = async (installSource?: 'registry' | 'bundled' | 'upload' | 'custom') => {
    const esClient = elasticsearchServiceMock.createInternalClient();
    await deletePrerequisiteAssets(
      { indexAssets: [], transformAssets, indexTemplatesAndPipelines: [], installSource },
      esClient
    );
    return esClient;
  };

  // Elasticsearch authorizes delete_dest_index against the identity stored on the transform.
  // For an uploaded package that is the uploader's API key, which normally cannot delete the
  // destination index — asking for it fails the whole call and strands the transform.
  it.each(['upload', 'custom'] as const)(
    'deletes a %s transform without its destination index',
    async (installSource) => {
      const esClient = await run(installSource);

      expect(deleteTransforms).toHaveBeenCalledWith(
        esClient,
        ['logs-my_package.probe-default-1.0.0'],
        false
      );
    }
  );

  it.each(['registry', 'bundled'] as const)(
    'deletes a %s transform together with its destination index',
    async (installSource) => {
      const esClient = await run(installSource);

      expect(deleteTransforms).toHaveBeenCalledWith(
        esClient,
        ['logs-my_package.probe-default-1.0.0'],
        true
      );
    }
  );

  it('keeps the destination index when the install source is unknown', async () => {
    await run(undefined);

    expect(deleteTransforms).toHaveBeenCalledWith(expect.anything(), expect.anything(), false);
  });
});
