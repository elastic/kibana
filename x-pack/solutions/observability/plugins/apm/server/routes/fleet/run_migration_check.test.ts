/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import { PackageNotFoundError } from '@kbn/fleet-plugin/server/errors';
import { createFleetStartContractMock } from '@kbn/fleet-plugin/server/mocks';
import { getLatestApmPackage } from './get_latest_apm_package';
import { isSuperuser } from './is_superuser';
import { runMigrationCheck } from './run_migration_check';

jest.mock('./get_latest_apm_package');
jest.mock('./is_superuser');

const getLatestApmPackageMock = jest.mocked(getLatestApmPackage);

const cloudApmPackagePolicy = {
  id: 'elastic-cloud-apm',
  package: { name: 'apm', version: '9.6.0' },
};

const runCheck = () => {
  const coreStart = coreMock.createStart();
  jest.mocked(isSuperuser).mockReturnValue(true);

  const fleetStart = createFleetStartContractMock();
  fleetStart.agentPolicyService.get.mockResolvedValue({
    package_policies: [cloudApmPackagePolicy],
  } as unknown as Awaited<ReturnType<typeof fleetStart.agentPolicyService.get>>);
  fleetStart.packagePolicyService.list.mockResolvedValue({
    items: [],
    total: 1,
    page: 1,
    perPage: 20,
  });

  return runMigrationCheck({
    config: { agent: { migrations: { enabled: true } } },
    plugins: { fleet: { start: async () => fleetStart }, security: {} },
    context: { core: Promise.resolve(coreMock.createRequestHandlerContext()) },
    core: { start: async () => coreStart },
    request: httpServerMock.createKibanaRequest(),
  } as unknown as Parameters<typeof runMigrationCheck>[0]);
};

describe('runMigrationCheck', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('returns the latest apm package version', async () => {
    getLatestApmPackageMock.mockResolvedValue({
      package: { name: 'apm', version: '9.7.0', title: 'Elastic APM' },
      policyTemplateInputVars: [],
    });

    expect(await runCheck()).toEqual({
      has_cloud_agent_policy: true,
      has_cloud_apm_package_policy: true,
      cloud_apm_migration_enabled: true,
      has_required_role: true,
      cloud_apm_package_policy: cloudApmPackagePolicy,
      has_apm_integrations: true,
      latest_apm_package_version: '9.7.0',
    });
  });

  it('leaves out the version when the apm package is not found', async () => {
    getLatestApmPackageMock.mockRejectedValue(
      new PackageNotFoundError('[apm] package not found in registry')
    );

    expect(await runCheck()).toEqual({
      has_cloud_agent_policy: true,
      has_cloud_apm_package_policy: true,
      cloud_apm_migration_enabled: true,
      has_required_role: true,
      cloud_apm_package_policy: cloudApmPackagePolicy,
      has_apm_integrations: true,
      latest_apm_package_version: undefined,
    });
  });

  it('fails when the apm package request fails for another reason', async () => {
    getLatestApmPackageMock.mockRejectedValue(new Error('Something else went wrong'));

    await expect(runCheck()).rejects.toThrow('Something else went wrong');
  });
});
