/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup } from '@kbn/core/public';
import type { CloudConfigType } from '.';
import {
  CLOUD_BILLING_ROLES,
  CLOUD_PROJECT_SEARCH_POWER_QUERY,
  CLOUD_SNAPSHOTS_PATH,
  ORGANIZATION_ACCESS_ROUTE,
  SEARCH_POWER_EDITOR_ROLES,
} from '../common/constants';
import type { CloudOrganizationAccess, CloudOrganizationAccessResponse } from '../common/types';
import { getFullCloudUrl, getProjectPageUrl, withTargetOrganization } from '../common/utils';
import type { CloudBasicUrls, CloudPrivilegedUrls } from './types';

/**
 * Service that manages all URLs for the Cloud plugin.
 */
export class CloudUrlsService {
  private config?: CloudConfigType;
  private coreSetup?: CoreSetup;
  private kibanaUrl?: string;
  private organizationAccess?: Promise<CloudOrganizationAccess | null>;

  public setup(config: CloudConfigType, coreSetup: CoreSetup, kibanaUrl: string | undefined) {
    this.config = config;
    this.coreSetup = coreSetup;
    this.kibanaUrl = kibanaUrl;
  }

  /**
   * Returns the set of "basic" URLs. No special privileges needed
   */
  public getUrls(): CloudBasicUrls {
    if (!this.config) {
      throw new Error('Cloud configuration is not set up');
    }

    const kibanaUrl = this.kibanaUrl;
    const {
      base_url: baseUrl,
      profile_url: profileUrl,
      organization_url: organizationUrl,
      deployments_url: deploymentsUrl,
      deployment_url: deploymentUrl,
      create_deployment_url: createDeploymentUrl,
      performance_url: performanceUrl,
      projects_url: projectsUrl,
      create_project_url: createProjectUrl,
      organization_id: organizationId,
    } = this.config;

    const withOrganization = (url: string) => withTargetOrganization(url, organizationId);
    const fullCloudDeploymentUrl = getFullCloudUrl(baseUrl, deploymentUrl);
    const getDeploymentPageUrl = (suffix: string) =>
      fullCloudDeploymentUrl ? withOrganization(`${fullCloudDeploymentUrl}${suffix}`) : undefined;

    return {
      baseUrl,
      kibanaUrl,
      deploymentsUrl: withOrganization(getFullCloudUrl(baseUrl, deploymentsUrl)),
      deploymentUrl: withOrganization(fullCloudDeploymentUrl),
      deploymentEditUrl: getDeploymentPageUrl('/edit'),
      deploymentSecurityUrl: getDeploymentPageUrl('/security'),
      deploymentUpgradeUrl: getDeploymentPageUrl('?show_upgrade=true'),
      createDeploymentUrl: withOrganization(getFullCloudUrl(baseUrl, createDeploymentUrl)),
      // Cloud UI ignores the target organization on user-scoped pages.
      profileUrl: getFullCloudUrl(baseUrl, profileUrl),
      organizationUrl: withOrganization(getFullCloudUrl(baseUrl, organizationUrl)),
      snapshotsUrl: getDeploymentPageUrl(`/${CLOUD_SNAPSHOTS_PATH}`),
      performanceUrl: withOrganization(getFullCloudUrl(baseUrl, performanceUrl)),
      projectsUrl: withOrganization(getFullCloudUrl(baseUrl, projectsUrl)),
      createProjectUrl: withOrganization(getFullCloudUrl(baseUrl, createProjectUrl)),
    };
  }

  /**
   * Returns the set of "privilged" URLs. Each requires a specific privilege to access.
   */
  public async getPrivilegedUrls(): Promise<CloudPrivilegedUrls> {
    if (!this.config) {
      throw new Error('Cloud configuration is not set up');
    }

    const coreStart = await this.getCoreStart();

    const [userRoles, organizationAccess] = await Promise.all([
      this.getCurrentUserRoles(coreStart),
      this.getOrganizationAccess(coreStart),
    ]);
    const { base_url: baseUrl, organization_id: organizationId } = this.config;
    const hasManageSecurity = Boolean(coreStart.application.capabilities.users?.save);

    // Without UIAM, fall back to role names: the `_ec_billing_admin` role doesn't reach Kibana, so
    // admins are treated as billing admins. On ECH a custom role named `admin` also gets billing links.
    const showBillingUrl = organizationAccess
      ? organizationAccess.canViewBillingDetails
      : userRoles.some((role) => CLOUD_BILLING_ROLES.includes(role));
    const conditionalFullCloudBillingUrl = showBillingUrl
      ? withTargetOrganization(getFullCloudUrl(baseUrl, this.config.billing_url), organizationId)
      : undefined;

    const fullCloudUsersAndRolesUrl = withTargetOrganization(
      getFullCloudUrl(baseUrl, this.config.users_and_roles_url),
      organizationId
    );
    const conditionalFullCloudUsersAndRolesUrl = hasManageSecurity
      ? fullCloudUsersAndRolesUrl
      : undefined;
    const showInviteUsersUrl = organizationAccess
      ? organizationAccess.canInviteOrganizationMembers
      : hasManageSecurity;
    const conditionalFullCloudInviteUsersUrl = showInviteUsersUrl
      ? fullCloudUsersAndRolesUrl
      : undefined;

    const showSearchPowerUrl =
      Boolean(this.config.serverless?.project_id) &&
      userRoles.some((role) => SEARCH_POWER_EDITOR_ROLES.includes(role));
    const searchPowerUrl = showSearchPowerUrl
      ? getProjectPageUrl(
          getFullCloudUrl(baseUrl, this.config.deployment_url),
          CLOUD_PROJECT_SEARCH_POWER_QUERY
        )
      : undefined;
    const conditionalFullCloudSearchPowerUrl =
      searchPowerUrl && withTargetOrganization(searchPowerUrl, organizationId);

    return {
      billingUrl: conditionalFullCloudBillingUrl,
      usersAndRolesUrl: conditionalFullCloudUsersAndRolesUrl,
      inviteUsersUrl: conditionalFullCloudInviteUsersUrl,
      searchPowerUrl: conditionalFullCloudSearchPowerUrl,
    };
  }

  private async getCoreStart() {
    const [coreStart] = (await this.coreSetup?.getStartServices()) || [];
    if (!coreStart) {
      throw new Error('Core setup is not available');
    }
    return coreStart;
  }

  /**
   * Asked once per page load: every `getPrivilegedUrls()` caller shares the answer, and a failed
   * request falls back to role-based checks rather than retrying.
   */
  private getOrganizationAccess(
    coreStart: Awaited<ReturnType<CoreSetup['getStartServices']>>[0]
  ): Promise<CloudOrganizationAccess | null> {
    if (!this.organizationAccess) {
      this.organizationAccess = this.config?.id
        ? coreStart.http
            .get<CloudOrganizationAccessResponse>(ORGANIZATION_ACCESS_ROUTE, { version: '1' })
            .then(({ access }) => access)
            .catch(() => null)
        : Promise.resolve(null);
    }
    return this.organizationAccess;
  }

  /**
   * Needed for determining access to privileged URLs, such as billing.
   */
  private async getCurrentUserRoles(
    coreStart: Awaited<ReturnType<CoreSetup['getStartServices']>>[0]
  ): Promise<readonly string[]> {
    let userRoles: readonly string[] = [];
    try {
      userRoles = (await coreStart.security.authc.getCurrentUser()).roles ?? [];
    } catch (e) {
      // If no user is available, we just return an empty array of roles
    }

    return userRoles;
  }
}
