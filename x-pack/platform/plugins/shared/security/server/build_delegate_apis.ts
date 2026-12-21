/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import { getAuthenticatedPrincipal } from '@kbn/core-security-common';
import type {
  CoreSecurityDelegateContract,
  GrantOrCloneUiamAPIKeyParams,
  GrantUiamAPIKeyParams,
  HTTPAuthorizationHeader,
  InvalidateUiamAPIKeyParams,
} from '@kbn/core-security-server';
import type { CoreUserProfileDelegateContract } from '@kbn/core-user-profile-server';
import type { Logger } from '@kbn/logging';
import type { AuditServiceSetup } from '@kbn/security-plugin-types-server';

import type { InternalAuthenticationServiceStart } from './authentication';
import { createFakeRequestEnrichment } from './authentication/fake_request_enrichment';
import type { OlsService } from './authorization/ols/ols_service';
import type { ServiceAccountsServiceStart } from './service_accounts';
import type { Session } from './session_management';
import { getPrintableSessionId } from './session_management';
import type { UiamAuthorizationCheck, UiamServicePublic } from './uiam';
import {
  UIAM_BILLING_DETAILS_READ_ACTION,
  UIAM_BILLING_DETAILS_RESOURCE_TYPE,
  UIAM_ORGANIZATION_INVITATION_CREATE_ACTION,
  UIAM_ORGANIZATION_INVITATION_RESOURCE_TYPE,
} from './uiam';
import type { UserProfileServiceStartInternal } from './user_profile';
import type { SecurityLicense } from '../common';

export const buildSecurityApi = ({
  getAuthc,
  getSession,
  getServiceAccounts,
  getOlsService,
  getUiam,
  organizationId,
  audit,
  config,
  license,
  logger,
}: {
  getAuthc: () => InternalAuthenticationServiceStart;
  getSession: () => Pick<Session, 'getSID'>;
  getServiceAccounts: () => ServiceAccountsServiceStart | null;
  getOlsService: () => Pick<OlsService, 'asScoped'>;
  getUiam: () => Pick<UiamServicePublic, 'checkAuthorization' | 'getEphemeralTokenHeaders'>;
  /**
   * The Cloud organization this Kibana belongs to, which scopes UIAM's organization resources.
   * Required for the checks to run when UIAM is enabled.
   */
  organizationId?: string;
  audit: AuditServiceSetup;
  config: {
    uiam?: { enabled: boolean };
    serviceAccounts?: { enabled: boolean };
    authz?: { ols?: { enabled: boolean } };
  };
  license: SecurityLicense;
  logger: Logger;
}): CoreSecurityDelegateContract => {
  const enrichment = createFakeRequestEnrichment(logger.get('fake-request-enrichment'));

  // `async` so that a missing service or organization surfaces as a rejected promise rather than
  // a synchronous throw, which callers of a promise-returning API would not expect.
  const checkUiamAccess = async (request: KibanaRequest, action: string, resourceType: string) => {
    // Without the organization UIAM would evaluate the check against no organization at all,
    // which denies every customer role and would hide a misconfiguration behind a plain `false`.
    if (!organizationId) {
      throw new Error(
        'Cloud organization access cannot be checked because Kibana is not configured with a Cloud organization.'
      );
    }
    const check: UiamAuthorizationCheck = {
      action,
      resource: { type: resourceType, organization_id: organizationId },
    };
    const { permitted } = await getUiam().checkAuthorization(request, [check]);
    return permitted;
  };

  const requireServiceAccounts = () => {
    const serviceAccounts = getServiceAccounts();
    if (!serviceAccounts) {
      throw new Error('Service accounts are not enabled');
    }
    return serviceAccounts;
  };

  const getCurrentUser: CoreSecurityDelegateContract['authc']['getCurrentUser'] = (request) => {
    if (request.isFakeRequest) {
      const override = enrichment.getOverride(request);
      if (override) return override;
    }
    return getAuthc().getCurrentUser(request);
  };

  const getPrincipal: CoreSecurityDelegateContract['authc']['getPrincipal'] = (request) => {
    // Fake requests never pass through the authenticator. Only the ones the service accounts
    // backend minted are known without I/O. The enrichment override is deliberately not
    // classified: it names the user a request acts for, not the credential (usually an API key)
    // that Elasticsearch authenticates it with.
    if (request.isFakeRequest) {
      return getServiceAccounts()?.backend.getFakeRequestPrincipal(request) ?? null;
    }

    const user = getCurrentUser(request);
    return user ? getAuthenticatedPrincipal(user) : null;
  };

  return {
    authc: {
      getCurrentUser,
      getPrincipal,
      getRedactedSessionId: async (request) => {
        const sid = await getSession().getSID(request);
        return sid ? getPrintableSessionId(sid) : undefined;
      },
      apiKeys: {
        areAPIKeysEnabled: () => getAuthc().apiKeys.areAPIKeysEnabled(),
        areCrossClusterAPIKeysEnabled: () => getAuthc().apiKeys.areAPIKeysEnabled(),
        grantAsInternalUser: (request, createParams, options) =>
          getAuthc().apiKeys.grantAsInternalUser(request, createParams, options),
        cloneAsInternalUser: (request, cloneParams) =>
          getAuthc().apiKeys.cloneAsInternalUser(request, cloneParams),
        create: (request, createParams) => getAuthc().apiKeys.create(request, createParams),
        update: (request, updateParams) => getAuthc().apiKeys.update(request, updateParams),
        validate: (apiKeyParams) => getAuthc().apiKeys.validate(apiKeyParams),
        invalidate: (request, params) => getAuthc().apiKeys.invalidate(request, params),
        invalidateAsInternalUser: (params) => getAuthc().apiKeys.invalidateAsInternalUser(params),
        uiam: config.uiam?.enabled
          ? {
              grant: (request: KibanaRequest, grantUiamApiKeyParams: GrantUiamAPIKeyParams) =>
                getAuthc().apiKeys.uiam!.grant(request, grantUiamApiKeyParams),
              grantOrClone: (
                request: KibanaRequest,
                grantOrCloneUiamApiKeyParams: GrantOrCloneUiamAPIKeyParams
              ) => getAuthc().apiKeys.uiam!.grantOrClone(request, grantOrCloneUiamApiKeyParams),
              invalidate: (
                request: KibanaRequest,
                invalidateUiamApiKeyParams: InvalidateUiamAPIKeyParams
              ) => getAuthc().apiKeys.uiam!.invalidate(request, invalidateUiamApiKeyParams),
              convert: (keys: string[]) => getAuthc().apiKeys.uiam!.convert(keys),
              getInternalCallerAttestationHeaders: (credential: HTTPAuthorizationHeader) =>
                getAuthc().apiKeys.uiam!.getInternalCallerAttestationHeaders(credential),
              isOwnClientAuthentication: (value: string) =>
                getAuthc().apiKeys.uiam!.isOwnClientAuthentication(value),
              isExternalApiKey: (request: KibanaRequest) =>
                getAuthc().apiKeys.uiam!.isExternalApiKey(request),
            }
          : null,
      },
      uiam: config.uiam?.enabled
        ? {
            // `async` so that a missing service surfaces as a rejected promise.
            getEphemeralTokenHeaders: async (request) =>
              getUiam().getEphemeralTokenHeaders(request),
          }
        : null,
    },
    authz: {
      ols: config.authz?.ols?.enabled
        ? {
            asScoped: (request) => {
              // Without a license, Security can't tell whether security is enabled in Elasticsearch,
              // so it can't enforce OLS for the request. Core then fails closed.
              if (!license.isLicenseAvailable()) {
                return undefined;
              }

              const scoped = getOlsService().asScoped(request);
              // Core gets only its contract methods, so that the methods internal to Security stay
              // out of reach of other plugins.
              return {
                enabled: scoped.isEnabled(),
                getPrincipal: () => scoped.getPrincipal(),
                getPermissions: (params) => scoped.getPermissions(params),
                authorizeObjectAccess: (params) => scoped.authorizeObjectAccess(params),
                ensureObjectAccess: (params) => scoped.ensureObjectAccess(params),
                filterVisible: (params) => scoped.filterVisible(params),
                getReadFilter: (params) => scoped.getReadFilter(params),
                validateInitialAcl: (params) => scoped.validateInitialAcl(params),
              };
            },
          }
        : null,
      uiam: config.uiam?.enabled
        ? {
            canViewBillingDetails: (request) =>
              checkUiamAccess(
                request,
                UIAM_BILLING_DETAILS_READ_ACTION,
                UIAM_BILLING_DETAILS_RESOURCE_TYPE
              ),
            canInviteOrganizationMembers: (request) =>
              checkUiamAccess(
                request,
                UIAM_ORGANIZATION_INVITATION_CREATE_ACTION,
                UIAM_ORGANIZATION_INVITATION_RESOURCE_TYPE
              ),
          }
        : null,
    },
    audit: {
      asScoped(request) {
        return audit.asScoped(request);
      },
      withoutRequest: {
        log: audit.withoutRequest.log,
        enabled: audit.withoutRequest.enabled,
        includeSavedObjectNames: audit.withoutRequest.includeSavedObjectNames,
      },
    },
    serviceAccounts: {
      isEnabled: () => config.serviceAccounts?.enabled === true,
      // `async` so that a disabled feature surfaces as a rejected promise rather than a
      // synchronous throw, which callers of a promise-returning API would not expect.
      create: async (request, params) => requireServiceAccounts().backend.create(request, params),
      delete: async (request, id, params) =>
        requireServiceAccounts().management.delete(request, id, params),
      bindWorkload: async (pluginId, request, params) =>
        requireServiceAccounts().workloads.bindWorkload(pluginId, request, params),
      unbindWorkload: async (pluginId, request, params) =>
        requireServiceAccounts().workloads.unbindWorkload(pluginId, request, params),
      bulkUpdateWorkloadBindings: async (pluginId, request, changes) =>
        requireServiceAccounts().workloads.bulkUpdateWorkloadBindings(pluginId, request, changes),
      getWorkloadBinding: async (pluginId, params) =>
        requireServiceAccounts().workloads.getBinding(pluginId, params),
      getWorkloadServiceAccountSummary: async (pluginId, params) =>
        requireServiceAccounts().workloads.getServiceAccountSummary(pluginId, params),
      withScopedRequestForWorkload: async (pluginId, params, fn) =>
        requireServiceAccounts().workloads.withScopedRequest(pluginId, params, fn),
    },
    fakeRequestEnricher: enrichment.enrichRequestWithUserProfile,
  };
};

export const buildUserProfileApi = ({
  getUserProfile,
}: {
  getUserProfile: () => UserProfileServiceStartInternal;
}): CoreUserProfileDelegateContract => {
  return {
    getCurrent: (params) => getUserProfile().getCurrent(params),
    getCurrentProfileId: (params) => getUserProfile().getCurrentProfileId(params),
    suggest: (params) => getUserProfile().suggest(params),
    bulkGet: (params) => getUserProfile().bulkGet(params),
    update: (uids, data) => getUserProfile().update(uids, data),
  };
};
