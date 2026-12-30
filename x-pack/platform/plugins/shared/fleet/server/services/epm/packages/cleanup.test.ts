/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';

import type { PackagePolicyClient } from '../../package_policy_service';
import * as storage from '../archive/storage';
import { packagePolicyService } from '../../package_policy';
import { auditLoggingService } from '../../audit_logging';

import { removeOldAssets } from './cleanup';

const mockInternalSoClientForSpace = jest.fn();
jest.mock('../..', () => ({
  appContextService: {
    getLogger: () => ({
      debug: jest.fn(),
    }),
    getInternalUserSOClientForSpaceId: (spaceId: string) => mockInternalSoClientForSpace(spaceId),
    getInternalUserSOClientWithoutSpaceExtension: jest.fn(),
  },
}));

jest.mock('../../package_policy');
jest.mock('../../audit_logging', () => ({
  auditLoggingService: { writeCustomSoAuditLog: jest.fn() },
}));

describe(' Cleanup old assets', () => {
  let soClient: jest.Mocked<SavedObjectsClientContract>;
  const packagePolicyServiceMock = packagePolicyService as jest.Mocked<PackagePolicyClient>;
  let removeArchiveEntriesMock: jest.MockedFunction<typeof storage.removeArchiveEntries>;

  function mockFindVersions(versions: string[]) {
    soClient.find.mockImplementation((options: any): Promise<any> => {
      if (options.type === 'epm-packages-assets') {
        return Promise.resolve({
          page: 0,
          per_page: 0,
          total: 0,
          saved_objects: [],
          aggregations: {
            versions: {
              buckets: versions.map((version) => ({ key: version })),
            },
          },
        });
      } else if (options.type === 'epm-packages') {
        return Promise.resolve({
          saved_objects: [
            {
              attributes: {
                package_assets: [
                  {
                    id: 'asset1',
                  },
                ],
              },
            },
          ],
        });
      }
      return Promise.resolve({});
    });
  }

  beforeEach(() => {
    soClient = savedObjectsClientMock.create();
    // The cleanup runs on the internal client; here it is the same mock the test configures.
    mockInternalSoClientForSpace.mockReset().mockReturnValue(soClient);
    packagePolicyServiceMock.listIds.mockClear();
    removeArchiveEntriesMock = jest.spyOn(storage, 'removeArchiveEntries') as any;
    removeArchiveEntriesMock.mockClear();
  });
  it('should remove old assets from 2 versions if none of the policies are using it', async () => {
    mockFindVersions(['0.3.3', '0.3.4']);
    packagePolicyServiceMock.listIds.mockResolvedValue({
      total: 0,
      items: [],
      page: 0,
      perPage: 0,
    });
    soClient.createPointInTimeFinder = jest.fn().mockResolvedValue({
      close: jest.fn(),
      find: function* asyncGenerator() {
        yield { saved_objects: [{ id: '1' }, { id: '2' }] };
      },
    });

    await removeOldAssets({ soClient, pkgName: 'apache', currentVersion: '1.0.0' });

    expect(removeArchiveEntriesMock).toHaveBeenCalledWith({
      savedObjectsClient: soClient,
      refs: [
        { id: '1', type: 'epm-packages-assets' },
        { id: '2', type: 'epm-packages-assets' },
      ],
    });
    expect(removeArchiveEntriesMock).toHaveBeenCalledTimes(2);
  });

  it('should not remove old assets if used by policies', async () => {
    mockFindVersions(['0.3.3']);
    packagePolicyServiceMock.listIds.mockResolvedValue({
      total: 1,
      items: [],
      page: 0,
      perPage: 0,
    });

    await removeOldAssets({ soClient, pkgName: 'apache', currentVersion: '1.0.0' });

    expect(removeArchiveEntriesMock).not.toHaveBeenCalled();
  });

  it('should not remove asset referened by epm-packages', async () => {
    mockFindVersions(['0.3.3']);
    packagePolicyServiceMock.listIds.mockResolvedValue({
      total: 0,
      items: [],
      page: 0,
      perPage: 0,
    });
    soClient.createPointInTimeFinder = jest.fn().mockResolvedValue({
      close: jest.fn(),
      find: function* asyncGenerator() {
        yield { saved_objects: [{ id: 'asset1' }, { id: '2' }] };
      },
    });

    await removeOldAssets({ soClient, pkgName: 'apache', currentVersion: '1.0.0' });

    expect(removeArchiveEntriesMock).toHaveBeenCalledWith({
      savedObjectsClient: soClient,
      refs: [{ id: '2', type: 'epm-packages-assets' }],
    });
  });

  it('should remove old assets from all pages', async () => {
    mockFindVersions(['0.3.3']);
    packagePolicyServiceMock.listIds.mockResolvedValue({
      total: 0,
      items: [],
      page: 0,
      perPage: 0,
    });
    soClient.createPointInTimeFinder = jest.fn().mockResolvedValue({
      close: jest.fn(),
      find: function* asyncGenerator() {
        yield { saved_objects: [{ id: '1' }, { id: '2' }] };
        yield { saved_objects: [{ id: '3' }] };
      },
    });

    await removeOldAssets({ soClient, pkgName: 'apache', currentVersion: '1.0.0' });

    expect(removeArchiveEntriesMock).toHaveBeenCalledWith({
      savedObjectsClient: soClient,
      refs: [
        { id: '1', type: 'epm-packages-assets' },
        { id: '2', type: 'epm-packages-assets' },
      ],
    });
    expect(removeArchiveEntriesMock).toHaveBeenCalledWith({
      savedObjectsClient: soClient,
      refs: [{ id: '3', type: 'epm-packages-assets' }],
    });
    expect(removeArchiveEntriesMock).toHaveBeenCalledTimes(2);
  });
  it('runs on an internal client for the request space, not the caller client', async () => {
    const callerClient = savedObjectsClientMock.create();
    callerClient.getCurrentNamespace.mockReturnValue('space-a');
    mockFindVersions(['0.3.3']);
    packagePolicyServiceMock.listIds.mockResolvedValue({
      total: 0,
      items: [],
      page: 0,
      perPage: 0,
    });
    soClient.createPointInTimeFinder = jest.fn().mockResolvedValue({
      close: jest.fn(),
      find: function* asyncGenerator() {
        yield { saved_objects: [{ id: '2' }] };
      },
    });

    await removeOldAssets({ soClient: callerClient, pkgName: 'apache', currentVersion: '1.0.0' });

    expect(mockInternalSoClientForSpace).toHaveBeenCalledWith('space-a');
    expect(removeArchiveEntriesMock).toHaveBeenCalledWith({
      savedObjectsClient: soClient,
      refs: [{ id: '2', type: 'epm-packages-assets' }],
    });
    expect(callerClient.find).not.toHaveBeenCalled();
  });
  it('counts the policies of every space before deleting the shared assets', async () => {
    mockFindVersions(['0.3.3']);
    packagePolicyServiceMock.listIds.mockResolvedValue({
      total: 1,
      items: [],
      page: 1,
      perPage: 1,
    });

    await removeOldAssets({ soClient, pkgName: 'apache', currentVersion: '1.0.0' });

    expect(packagePolicyServiceMock.listIds).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ spaceIds: ['*'] })
    );
    expect(removeArchiveEntriesMock).not.toHaveBeenCalled();
  });

  it('writes an audit event for each deleted asset', async () => {
    mockFindVersions(['0.3.3']);
    packagePolicyServiceMock.listIds.mockResolvedValue({
      total: 0,
      items: [],
      page: 1,
      perPage: 1,
    });
    soClient.createPointInTimeFinder = jest.fn().mockResolvedValue({
      close: jest.fn(),
      find: function* asyncGenerator() {
        yield { saved_objects: [{ id: 'asset1' }, { id: '2' }, { id: '3' }] };
      },
    });
    (auditLoggingService.writeCustomSoAuditLog as jest.Mock).mockClear();

    await removeOldAssets({ soClient, pkgName: 'apache', currentVersion: '1.0.0' });

    // asset1 is referenced by epm-packages, so it is neither deleted nor audited.
    expect(auditLoggingService.writeCustomSoAuditLog).toHaveBeenCalledTimes(2);
    expect(auditLoggingService.writeCustomSoAuditLog).toHaveBeenCalledWith({
      action: 'delete',
      id: '2',
      savedObjectType: 'epm-packages-assets',
    });
  });

  it('compares the versions as semver, so an upgrade from 2.8.2 to 2.12.0 still cleans up', async () => {
    soClient.find.mockImplementation((options: any): Promise<any> => {
      if (options.type === 'epm-packages-assets') {
        return Promise.resolve({
          page: 0,
          per_page: 0,
          total: 0,
          saved_objects: [],
          aggregations: {
            versions: { buckets: [{ key: '2.8.2' }, { key: '2.12.0' }] },
          },
        });
      }
      return Promise.resolve({ saved_objects: [{ attributes: { package_assets: [] } }] });
    });
    packagePolicyServiceMock.listIds.mockResolvedValue({
      total: 0,
      items: [],
      page: 0,
      perPage: 0,
    });
    soClient.createPointInTimeFinder = jest.fn().mockResolvedValue({
      close: jest.fn(),
      find: function* asyncGenerator() {
        yield { saved_objects: [{ id: '1' }] };
      },
    });

    await removeOldAssets({ soClient, pkgName: 'sentinel_one', currentVersion: '2.12.0' });

    // "2.8.2" sorts above "2.12.0" as a string, but it is an older version and has to be removed.
    expect(packagePolicyServiceMock.listIds).toHaveBeenCalledTimes(1);
    expect(packagePolicyServiceMock.listIds).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        kuery: expect.stringContaining('package.version:2.8.2'),
      })
    );
    const versionsQuery = soClient.find.mock.calls.find(
      ([options]: any[]) => options.type === 'epm-packages-assets'
    )?.[0];
    expect(versionsQuery?.aggs?.versions).toEqual({
      terms: { field: 'epm-packages-assets.attributes.package_version', size: 1000 },
    });
  });
});
