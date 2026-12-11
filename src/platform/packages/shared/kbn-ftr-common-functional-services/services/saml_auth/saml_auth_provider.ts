/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { GetCookieOptions } from '@kbn/test';
import { SamlSessionManager } from '@kbn/test';
import expect from '@kbn/expect';
import { REPO_ROOT } from '@kbn/repo-info';
import { resolve } from 'path';
import getopts from 'getopts';
import type { ServerlessProjectType } from '@kbn/es';
import type { FtrProviderContext } from '../ftr_provider_context';
import { getAuthProvider } from './get_auth_provider';
import type { InternalRequestHeader } from './default_request_headers';

export interface RoleCredentials {
  apiKey: { id: string; name: string };
  apiKeyHeader: { Authorization: string };
}

export interface CookieCredentials {
  Cookie: string;
  // supertest.set() expects an object that matches IncomingHttpHeaders type, that needs to accept arbitrary key-value pairs as headers
  // We extend the interface with an index signature to resolve this.
  [header: string]: string;
}

export interface KibanaRoleDescriptors {
  kibana: any;
  elasticsearch?: any;
}

const throwIfRoleNotSet = (role: string, customRole: string, roleDescriptors: Map<string, any>) => {
  if (role === customRole && !roleDescriptors.get(customRole)) {
    throw new Error(
      `Set privileges for '${customRole}' using 'samlAuth.setCustomRole' before authentication.`
    );
  }
};

export function SamlAuthProvider({ getService }: FtrProviderContext) {
  const config = getService('config');
  const log = getService('log');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const isCloud = !!process.env.TEST_CLOUD;

  const authRoleProvider = getAuthProvider({ config });
  const supportedRoleDescriptors = authRoleProvider.getSupportedRoleDescriptors();
  const supportedRoles = Array.from(supportedRoleDescriptors.keys());
  const customRolesFileName = process.env.ROLES_FILENAME_OVERRIDE;
  const cloudUsersFilePath = resolve(REPO_ROOT, '.ftr', customRolesFileName ?? 'role_users.json');

  const kbnServerOptions = getopts(config.get('kbnTestServer.serverArgs'), {
    boolean: ['xpack.security.uiam.enabled'],
    string: ['serverless', 'xpack.cloud.organization_id'],
  });

  // Sharing the instance within FTR config run means cookies are persistent for each role between tests.
  const sessionManager = new SamlSessionManager({
    hostOptions: {
      protocol: config.get('servers.kibana.protocol'),
      hostname: config.get('servers.kibana.hostname'),
      port: isCloud ? undefined : config.get('servers.kibana.port'),
      username: config.get('servers.kibana.username'),
      password: config.get('servers.kibana.password'),
    },
    log,
    isCloud,
    supportedRoles: {
      roles: supportedRoles,
      sourcePath: authRoleProvider.getRolesDefinitionPath(),
    },
    cloudUsersFilePath,
    serverless: !!kbnServerOptions.serverless
      ? {
          uiam: kbnServerOptions['xpack.security.uiam.enabled'] ?? false,
          projectType: kbnServerOptions.serverless as ServerlessProjectType,
          organizationId: kbnServerOptions['xpack.cloud.organization_id']!,
        }
      : undefined,
  });

  const DEFAULT_ROLE = authRoleProvider.getDefaultRole();
  const COMMON_REQUEST_HEADERS = authRoleProvider.getCommonRequestHeader();
  const INTERNAL_REQUEST_HEADERS = authRoleProvider.getInternalRequestHeader();
  const CUSTOM_ROLE = authRoleProvider.getCustomRole();
  const isCustomRoleEnabled = authRoleProvider.isCustomRoleEnabled();
  const distroName = authRoleProvider.isServerless()
    ? `serverless ${authRoleProvider.getProjectType()} project`
    : 'stateful deployment';

  const getAdminCredentials = async () => {
    return await sessionManager.getApiCredentialsForRole('admin');
  };

  const createApiKeyPayload = (role: string, roleDescriptors: any) => {
    return {
      name: `myTestApiKey_${role}`,
      metadata: {},
      ...(role === CUSTOM_ROLE
        ? { kibana_role_descriptors: roleDescriptors }
        : { role_descriptors: roleDescriptors }),
    };
  };

  return {
    /**
     * Returns a Cookie string containing the session token for the specified role.
     * This string can be used to update browser cookies and login with the designated role.
     *
     * @param role - The SAML role for which the session token is required.
     * @param options - Optional settings to control session behavior, such as forcing a new session.
     * @returns A string with the Cookie token
     *
     * @throws If the specified role is a custom role without a predefined descriptor.
     */
    async getInteractiveUserSessionCookieWithRoleScope(role: string, options?: GetCookieOptions) {
      // Custom role has no descriptors by default, check if it was added before authentication
      throwIfRoleNotSet(role, CUSTOM_ROLE, supportedRoleDescriptors);
      return sessionManager.getInteractiveUserSessionCookieWithRoleScope(role, options);
    },

    /**
     * Returns an object containing a Cookie header with the session token for the specified role.
     * This header can be used for authenticating API requests as the designated role.
     *
     * @param role - The SAML role for which the session token is required.
     * @param options - Optional settings to control session behavior, such as forcing a new session.
     * @returns An object with the Cookie header for API authentication.
     *
     * @throws If the specified role is a custom role without a predefined descriptor.
     */
    async getM2MApiCookieCredentialsWithRoleScope(
      role: string,
      options?: GetCookieOptions
    ): Promise<CookieCredentials> {
      // Custom role has no descriptors by default, check if it was added before authentication
      throwIfRoleNotSet(role, CUSTOM_ROLE, supportedRoleDescriptors);
      return sessionManager.getApiCredentialsForRole(role, options);
    },

    async getM2MApiCookieCredentialsWithCustomRoleScope(
      options?: GetCookieOptions
    ): Promise<CookieCredentials> {
      return this.getM2MApiCookieCredentialsWithRoleScope(CUSTOM_ROLE, options);
    },

    async getEmail(
      role: string,
      options?: Pick<GetCookieOptions, 'organizationRoles' | 'projectRoles'>
    ) {
      return sessionManager.getEmail(role, options);
    },

    async getUserData(role: string) {
      return sessionManager.getUserData(role);
    },

    checkRoleIsSupported(role: string): void {
      if (role === CUSTOM_ROLE && !isCustomRoleEnabled) {
        throw new Error(
          `Custom roles are disabled for the current ${distroName}. Please use built-in roles or update the FTR config file to enable custom roles.`
        );
      }
      if (!supportedRoles.includes(role)) {
        throw new Error(
          `The '${role}' role is not supported for the current ${distroName}. Supported roles are: ${supportedRoles.join(
            ', '
          )}. Default roles are defined in '${authRoleProvider.getRolesDefinitionPath()}'. If you need to use a custom role, use 'samlAuth.CUSTOM_ROLE' instead.`
        );
      }
    },

    async createM2mApiKeyWithDefaultRoleScope() {
      log.debug(`Creating API key for default role: [${DEFAULT_ROLE}]`);
      return this.createM2mApiKeyWithRoleScope(DEFAULT_ROLE);
    },

    async createM2mApiKeyWithRoleScope(role: string): Promise<RoleCredentials> {
      this.checkRoleIsSupported(role);
      // Get admin credentials in order to create the API key
      const adminCookieHeader = await getAdminCredentials();
      let roleDescriptors = {};

      if (role !== 'admin') {
        const roleDescriptor = supportedRoleDescriptors.get(role);
        if (!roleDescriptor) {
          throw new Error(
            role === CUSTOM_ROLE
              ? `Before creating API key for '${CUSTOM_ROLE}', use 'samlAuth.setCustomRole' to set the role privileges`
              : `Cannot create API key for role "${role}", role descriptor is not defined in '${authRoleProvider.getRolesDefinitionPath()}'`
          );
        }
        log.debug(
          `Creating API key for ${role} with privileges: ${JSON.stringify(roleDescriptor)}`
        );
        roleDescriptors = { [role]: roleDescriptor };
      }

      const payload = createApiKeyPayload(role, roleDescriptors);
      const response = await supertestWithoutAuth
        .post('/internal/security/api_key')
        .set(INTERNAL_REQUEST_HEADERS)
        .set(adminCookieHeader)
        .send(payload);

      if (response.status !== 200) {
        throw new Error(
          `Failed to create API key for '${role}' role with response text: ${response.text}`
        );
      }

      const apiKey = response.body;
      const apiKeyHeader = { Authorization: 'ApiKey ' + apiKey.encoded };

      log.debug(`Created API key for role: [${role}]`);
      return { apiKey, apiKeyHeader };
    },

    async createM2mApiKeyWithCustomRoleScope() {
      return this.createM2mApiKeyWithRoleScope(CUSTOM_ROLE);
    },

    async invalidateM2mApiKeyWithRoleScope(roleCredentials: RoleCredentials) {
      // Get admin credentials in order to invalidate the API key
      const adminCookieHeader = await getAdminCredentials();

      const { status } = await supertestWithoutAuth
        .post('/internal/security/api_key/invalidate')
        .set(INTERNAL_REQUEST_HEADERS)
        .set(adminCookieHeader)
        .send({
          apiKeys: [{ id: roleCredentials.apiKey.id, name: roleCredentials.apiKey.name }],
          isAdmin: true,
        });

      expect(status).to.be(200);
    },

    async setCustomRole(descriptors: KibanaRoleDescriptors) {
      if (!isCustomRoleEnabled) {
        throw new Error(`Custom roles are not supported for the current deployment`);
      }
      log.debug(`Updating role '${CUSTOM_ROLE}'`);
      const adminCookieHeader = await getAdminCredentials();

      const customRoleDescriptors = {
        kibana: descriptors.kibana,
        elasticsearch: descriptors.elasticsearch ?? [],
      };

      const response = await supertestWithoutAuth
        .put(`/api/security/role/${CUSTOM_ROLE}`)
        .set(INTERNAL_REQUEST_HEADERS)
        .set(adminCookieHeader)
        .send(customRoleDescriptors);

      if (response.status !== 204) {
        const baseErrorMessage = `Failed to update custom role, status code: ${response.status}.`;
        const additionalMessage =
          response.status === 403
            ? isCloud
              ? ` \nEnsure the user listed as 'admin' in '${cloudUsersFilePath}' has the required privileges.`
              : ` \nEnsure the 'admin' role has the required privileges in '${authRoleProvider.getRolesDefinitionPath()}'.`
            : '';
        throw new Error(baseErrorMessage + additionalMessage);
      }

      // Update descriptors for the custom role, it will be used to create API key
      supportedRoleDescriptors.set(CUSTOM_ROLE, customRoleDescriptors);
    },

    async deleteCustomRole() {
      if (!isCustomRoleEnabled) {
        throw new Error(`Custom roles are not supported for the current deployment`);
      }

      if (supportedRoleDescriptors.get(CUSTOM_ROLE)) {
        log.debug(`Deleting role '${CUSTOM_ROLE}'`);
        const adminCookieHeader = await getAdminCredentials();

        // Resetting descriptors for the custom role, even if role deletion fails
        supportedRoleDescriptors.set(CUSTOM_ROLE, null);
        log.debug(`'${CUSTOM_ROLE}' descriptors  were reset`);

        const { status } = await supertestWithoutAuth
          .delete(`/api/security/role/${CUSTOM_ROLE}`)
          .set(INTERNAL_REQUEST_HEADERS)
          .set(adminCookieHeader);

        expect(status).to.be(204);
      }
    },

    getCommonRequestHeader() {
      return COMMON_REQUEST_HEADERS;
    },

    getInternalRequestHeader(): InternalRequestHeader {
      return INTERNAL_REQUEST_HEADERS;
    },

    DEFAULT_ROLE,
    CUSTOM_ROLE,
  };
}
