/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, securityServiceMock } from '@kbn/core/public/mocks';
import type { CloudConfigType } from '.';
import type { CloudOrganizationAccess } from '../common/types';
import { CloudUrlsService } from './urls';

const baseConfig = {
  base_url: 'https://cloud.elastic.co',
  billing_url: '/billing/',
  deployments_url: '/user/deployments',
  deployment_url: '/abc123',
  create_deployment_url: '/deployments/create',
  profile_url: '/user/settings/',
  organization_url: '/account/',
  performance_url: '/performance/',
  projects_url: '/projects/',
  create_project_url: '/projects/create',
  users_and_roles_url: '/users_and_roles/',
};

const serverlessConfig = {
  ...baseConfig,
  deployment_url: '/projects/vectordb/abc123/',
  serverless: { project_id: 'abc123' },
};

const kibanaUrl = 'https://cloud.elastic.co/abc123/kibana';

describe('Cloud Plugin URLs Service', () => {
  const setupServiceWithRolesAndCapabilities = (
    userRoles: string[] = [],
    capabilities: Record<string, Record<string, boolean>> = {},
    config: CloudConfigType = baseConfig,
    organizationAccess: CloudOrganizationAccess | null = null
  ) => {
    const urls = new CloudUrlsService();

    const coreSetup = coreMock.createSetup();
    coreSetup.http.get.mockResolvedValue({ elasticsearch_url: 'elasticsearch-url' });

    const coreStart = coreMock.createStart();
    coreStart.http.get.mockResolvedValue({ access: organizationAccess });
    coreStart.security.authc.getCurrentUser.mockResolvedValue(
      securityServiceMock.createMockAuthenticatedUser({
        roles: userRoles,
      })
    );

    // Mock capabilities
    Object.entries(capabilities).forEach(([key, value]) => {
      (coreStart.application.capabilities as Record<string, Record<string, boolean>>)[key] = value;
    });

    coreSetup.getStartServices.mockResolvedValue([coreStart, {}, {}]);

    urls.setup(config, coreSetup, kibanaUrl);

    return { urls };
  };

  const setupService = () => {
    return setupServiceWithRolesAndCapabilities([]);
  };

  it('exposes basic Cloud URLs', () => {
    const { urls } = setupService();

    expect(urls.getUrls()).toEqual({
      baseUrl: 'https://cloud.elastic.co',
      deploymentUrl: 'https://cloud.elastic.co/abc123',
      deploymentEditUrl: 'https://cloud.elastic.co/abc123/edit',
      deploymentSecurityUrl: 'https://cloud.elastic.co/abc123/security',
      deploymentUpgradeUrl: 'https://cloud.elastic.co/abc123?show_upgrade=true',
      deploymentsUrl: 'https://cloud.elastic.co/user/deployments',
      createDeploymentUrl: 'https://cloud.elastic.co/deployments/create',
      kibanaUrl: 'https://cloud.elastic.co/abc123/kibana',
      organizationUrl: 'https://cloud.elastic.co/account/',
      performanceUrl: 'https://cloud.elastic.co/performance/',
      profileUrl: 'https://cloud.elastic.co/user/settings/',
      projectsUrl: 'https://cloud.elastic.co/projects/',
      createProjectUrl: 'https://cloud.elastic.co/projects/create',
      snapshotsUrl: 'https://cloud.elastic.co/abc123/elasticsearch/snapshots/',
    });
  });

  it('targets the organization in every Cloud URL', async () => {
    const { urls } = setupServiceWithRolesAndCapabilities(
      ['admin'],
      { users: { save: true } },
      { ...serverlessConfig, deployment_url: '/projects/vectordb/abc123', organization_id: 'org1' }
    );

    expect(urls.getUrls()).toEqual({
      baseUrl: 'https://cloud.elastic.co',
      kibanaUrl: 'https://cloud.elastic.co/abc123/kibana',
      deploymentUrl: 'https://cloud.elastic.co/projects/vectordb/abc123#uTargetOrganizationId=org1',
      deploymentEditUrl:
        'https://cloud.elastic.co/projects/vectordb/abc123/edit#uTargetOrganizationId=org1',
      deploymentSecurityUrl:
        'https://cloud.elastic.co/projects/vectordb/abc123/security#uTargetOrganizationId=org1',
      deploymentUpgradeUrl:
        'https://cloud.elastic.co/projects/vectordb/abc123?show_upgrade=true#uTargetOrganizationId=org1',
      deploymentsUrl: 'https://cloud.elastic.co/user/deployments#uTargetOrganizationId=org1',
      createDeploymentUrl: 'https://cloud.elastic.co/deployments/create#uTargetOrganizationId=org1',
      organizationUrl: 'https://cloud.elastic.co/account#uTargetOrganizationId=org1',
      performanceUrl: 'https://cloud.elastic.co/performance#uTargetOrganizationId=org1',
      profileUrl: 'https://cloud.elastic.co/user/settings/',
      projectsUrl: 'https://cloud.elastic.co/projects#uTargetOrganizationId=org1',
      createProjectUrl: 'https://cloud.elastic.co/projects/create#uTargetOrganizationId=org1',
      snapshotsUrl:
        'https://cloud.elastic.co/projects/vectordb/abc123/elasticsearch/snapshots#uTargetOrganizationId=org1',
    });
    await expect(urls.getPrivilegedUrls()).resolves.toEqual({
      billingUrl: 'https://cloud.elastic.co/billing#uTargetOrganizationId=org1',
      usersAndRolesUrl: 'https://cloud.elastic.co/users_and_roles#uTargetOrganizationId=org1',
      inviteUsersUrl: 'https://cloud.elastic.co/users_and_roles#uTargetOrganizationId=org1',
      searchPowerUrl:
        'https://cloud.elastic.co/projects/vectordb/abc123?tab=settings&edit=search_power#uTargetOrganizationId=org1',
    });
  });

  it.each([
    ['superuser', 'https://cloud.elastic.co/billing/'],
    ['admin', 'https://cloud.elastic.co/billing/'],
    ['developer', undefined],
  ])(
    'exposes privileged Search Power URL in Serverless when user has the %s role',
    async (role, billingUrl) => {
      const { urls } = setupServiceWithRolesAndCapabilities([role], {}, serverlessConfig);

      await expect(urls.getPrivilegedUrls()).resolves.toEqual({
        billingUrl,
        usersAndRolesUrl: undefined,
        searchPowerUrl:
          'https://cloud.elastic.co/projects/vectordb/abc123?tab=settings&edit=search_power',
      });
    }
  );

  it('exposes privileged Search Power URL when one of several roles can edit Search Power', async () => {
    const { urls } = setupServiceWithRolesAndCapabilities(
      ['viewer', 'developer'],
      {},
      serverlessConfig
    );

    await expect(urls.getPrivilegedUrls()).resolves.toEqual({
      billingUrl: undefined,
      usersAndRolesUrl: undefined,
      searchPowerUrl:
        'https://cloud.elastic.co/projects/vectordb/abc123?tab=settings&edit=search_power',
    });
  });

  it('does not expose privileged Search Power URL when user roles cannot edit Search Power', async () => {
    const { urls } = setupServiceWithRolesAndCapabilities(['viewer'], {}, serverlessConfig);

    await expect(urls.getPrivilegedUrls()).resolves.toEqual(
      expect.objectContaining({ searchPowerUrl: undefined })
    );
  });

  it('does not expose privileged Search Power URL outside of Serverless', async () => {
    const { urls } = setupServiceWithRolesAndCapabilities(['superuser']);

    await expect(urls.getPrivilegedUrls()).resolves.toEqual(
      expect.objectContaining({ searchPowerUrl: undefined })
    );
  });

  it.each(['superuser', 'admin'])(
    'exposes privileged billing URL when user has the %s role',
    async (role) => {
      const { urls } = setupServiceWithRolesAndCapabilities([role, 'other_role']);

      await expect(urls.getPrivilegedUrls()).resolves.toEqual({
        billingUrl: 'https://cloud.elastic.co/billing/',
        usersAndRolesUrl: undefined,
      });
    }
  );

  it('does not expose privileged billing URL if user does not have an admin role', async () => {
    const { urls } = setupServiceWithRolesAndCapabilities(['other_role']);

    await expect(urls.getPrivilegedUrls()).resolves.toEqual({
      billingUrl: undefined,
      usersAndRolesUrl: undefined,
    });
  });

  it('exposes privileged users and roles URL when user has manage_security privilege', async () => {
    const { urls } = setupServiceWithRolesAndCapabilities([], { users: { save: true } });

    await expect(urls.getPrivilegedUrls()).resolves.toEqual({
      billingUrl: undefined,
      usersAndRolesUrl: 'https://cloud.elastic.co/users_and_roles/',
      inviteUsersUrl: 'https://cloud.elastic.co/users_and_roles/',
    });
  });

  it('does not expose privileged users and roles URL when user lacks manage_security privilege', async () => {
    const { urls } = setupServiceWithRolesAndCapabilities([], { users: { save: false } });

    await expect(urls.getPrivilegedUrls()).resolves.toEqual({
      billingUrl: undefined,
      usersAndRolesUrl: undefined,
    });
  });

  it('exposes both privileged URLs when user has both privileges', async () => {
    const { urls } = setupServiceWithRolesAndCapabilities(['admin'], {
      users: { save: true },
    });

    await expect(urls.getPrivilegedUrls()).resolves.toEqual({
      billingUrl: 'https://cloud.elastic.co/billing/',
      usersAndRolesUrl: 'https://cloud.elastic.co/users_and_roles/',
      inviteUsersUrl: 'https://cloud.elastic.co/users_and_roles/',
    });
  });

  it.each([
    [
      'hides billing and invite links from a project admin without organization access',
      { canViewBillingDetails: false, canInviteOrganizationMembers: false },
      ['admin'],
      {
        billingUrl: undefined,
        usersAndRolesUrl: 'https://cloud.elastic.co/users_and_roles/',
        inviteUsersUrl: undefined,
      },
    ],
    [
      'shows billing and invite links to an organization admin without a project admin role',
      { canViewBillingDetails: true, canInviteOrganizationMembers: true },
      ['viewer'],
      {
        billingUrl: 'https://cloud.elastic.co/billing/',
        usersAndRolesUrl: 'https://cloud.elastic.co/users_and_roles/',
        inviteUsersUrl: 'https://cloud.elastic.co/users_and_roles/',
      },
    ],
  ])('with UIAM, %s', async (_, organizationAccess, roles, expected) => {
    const { urls } = setupServiceWithRolesAndCapabilities(
      roles,
      { users: { save: true } },
      { ...baseConfig, id: 'cloud-id' },
      organizationAccess
    );

    await expect(urls.getPrivilegedUrls()).resolves.toEqual(expected);
  });
});
