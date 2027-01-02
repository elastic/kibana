/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type {
  AuditLogger,
  CoreSecurityDelegateContract,
  ServiceAccount,
} from '@kbn/core-security-server';
import { HTTPAuthorizationHeader } from '@kbn/core-security-server';
import type { UserProfileData } from '@kbn/core-user-profile-common';
import type { CoreUserProfileDelegateContract } from '@kbn/core-user-profile-server';
import { AclChangeError, type AclDecision } from '@kbn/ols';

import { auditServiceMock } from './audit/mocks';
import { authenticationServiceMock } from './authentication/authentication_service.mock';
import { scopedOlsServiceMock } from './authorization/ols/scoped_ols_service.mock';
import { buildSecurityApi, buildUserProfileApi } from './build_delegate_apis';
import { securityMock } from './mocks';
import { serviceAccountsServiceMock } from './service_accounts/service_accounts_service.mock';
import { getPrintableSessionId } from './session_management';
import { sessionMock } from './session_management/session.mock';
import { uiamServiceMock } from './uiam/uiam_service.mock';
import { userProfileServiceMock } from './user_profile/user_profile_service.mock';
import { licenseMock } from '../common/licensing/index.mock';

describe('buildSecurityApi', () => {
  let authc: ReturnType<typeof authenticationServiceMock.createStart>;
  let auditService: ReturnType<typeof auditServiceMock.create>;
  let session: ReturnType<typeof sessionMock.create>;
  let serviceAccounts: ReturnType<typeof serviceAccountsServiceMock.createStart> | null;
  let uiam: ReturnType<typeof uiamServiceMock.create>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let api: CoreSecurityDelegateContract;

  beforeEach(() => {
    authc = authenticationServiceMock.createStart();
    auditService = auditServiceMock.create();
    session = sessionMock.create();
    serviceAccounts = serviceAccountsServiceMock.createStart();
    uiam = uiamServiceMock.create();
    logger = loggingSystemMock.createLogger();
    api = buildSecurityApi({
      getAuthc: () => authc,
      getSession: () => session,
      getServiceAccounts: () => serviceAccounts,
      getOlsService: jest.fn(),
      getUiam: () => uiam,
      audit: auditService,
      config: { uiam: { enabled: false } },
      license: licenseMock.create(),
      logger,
    });
  });

  describe('authc.getCurrentUser', () => {
    it('properly delegates to the service', () => {
      const request = httpServerMock.createKibanaRequest();
      api.authc.getCurrentUser(request);

      expect(authc.getCurrentUser).toHaveBeenCalledTimes(1);
      expect(authc.getCurrentUser).toHaveBeenCalledWith(request);
    });

    it('returns the result from the service', async () => {
      const request = httpServerMock.createKibanaRequest();
      const delegateReturn = securityMock.createMockAuthenticatedUser();

      authc.getCurrentUser.mockReturnValue(delegateReturn);

      const currentUser = api.authc.getCurrentUser(request);

      expect(currentUser).toBe(delegateReturn);
    });

    it('returns the enriched override for fake requests when the enricher has bound a profile', () => {
      const request = httpServerMock.createFakeKibanaRequest({});

      api.fakeRequestEnricher(request, { profileId: 'u_test_profile_123', username: 'jdoe' });

      const user = api.authc.getCurrentUser(request);

      expect(authc.getCurrentUser).not.toHaveBeenCalled();
      expect(user!.profile_uid).toBe('u_test_profile_123');
      expect(user!.username).toBe('jdoe');
    });

    it('falls back to the authentication service for fake requests without an enrichment', () => {
      const request = httpServerMock.createFakeKibanaRequest({});
      const delegateReturn = securityMock.createMockAuthenticatedUser();
      authc.getCurrentUser.mockReturnValue(delegateReturn);

      const user = api.authc.getCurrentUser(request);

      expect(authc.getCurrentUser).toHaveBeenCalledTimes(1);
      expect(authc.getCurrentUser).toHaveBeenCalledWith(request);
      expect(user).toBe(delegateReturn);
    });
  });

  describe('authc.getPrincipal', () => {
    it('classifies the current user of a real request', () => {
      const request = httpServerMock.createKibanaRequest();
      authc.getCurrentUser.mockReturnValue(
        securityMock.createMockAuthenticatedUser({
          username: 'creator',
          authentication_provider: { type: 'http', name: '__http__' },
          api_key: { id: 'key-id', name: 'key', managed_by: 'elasticsearch' },
        })
      );

      expect(api.authc.getPrincipal(request)).toEqual({
        type: 'api_key',
        apiKeyId: 'key-id',
        variant: 'stack',
      });
      expect(authc.getCurrentUser).toHaveBeenCalledWith(request);
      expect(serviceAccounts!.backend.getFakeRequestPrincipal).not.toHaveBeenCalled();
    });

    it('returns null when no user is authenticated', () => {
      authc.getCurrentUser.mockReturnValue(null);

      expect(api.authc.getPrincipal(httpServerMock.createKibanaRequest())).toBeNull();
    });

    it('answers a service-account-bound fake request from the backend without consulting authc', () => {
      const request = httpServerMock.createFakeKibanaRequest({});
      const principal = {
        type: 'service_account' as const,
        serviceAccountId: 'sa-id',
        variant: 'uiam' as const,
      };
      serviceAccounts!.backend.getFakeRequestPrincipal.mockReturnValue(principal);

      expect(api.authc.getPrincipal(request)).toBe(principal);
      expect(serviceAccounts!.backend.getFakeRequestPrincipal).toHaveBeenCalledWith(request);
      expect(authc.getCurrentUser).not.toHaveBeenCalled();
    });

    // The enrichment names the user a fake request acts for, not the credential Elasticsearch
    // authenticates it with, which for Task Manager requests is an API key.
    it('returns null for an enriched fake request rather than classifying its bound user', () => {
      const request = httpServerMock.createFakeKibanaRequest({
        headers: { authorization: 'ApiKey dGFzay1rZXk6c2VjcmV0' },
      });
      api.fakeRequestEnricher(request, { profileId: 'u_test_profile_123', username: 'jdoe' });

      expect(api.authc.getPrincipal(request)).toBeNull();
      expect(api.authc.getCurrentUser(request)).toMatchObject({ username: 'jdoe' });
    });

    it('returns null for a fake request that is not bound to a service account, without consulting authc', () => {
      authc.getCurrentUser.mockReturnValue(securityMock.createMockAuthenticatedUser());

      expect(api.authc.getPrincipal(httpServerMock.createFakeKibanaRequest({}))).toBeNull();
      expect(authc.getCurrentUser).not.toHaveBeenCalled();
    });

    it('returns null for fake requests when service accounts are not enabled', () => {
      serviceAccounts = null;

      expect(api.authc.getPrincipal(httpServerMock.createFakeKibanaRequest({}))).toBeNull();
      expect(authc.getCurrentUser).not.toHaveBeenCalled();
    });
  });

  describe('fakeRequestEnricher', () => {
    it('binds a profile_uid and username that are then surfaced via getCurrentUser', () => {
      const request = httpServerMock.createFakeKibanaRequest({});

      api.fakeRequestEnricher(request, { profileId: 'u_test_profile_123', username: 'jdoe' });

      const user = api.authc.getCurrentUser(request);
      expect(user!.profile_uid).toBe('u_test_profile_123');
      expect(user!.username).toBe('jdoe');
    });

    it('throws when called on a real (non-fake) request', () => {
      const request = httpServerMock.createKibanaRequest();
      expect(() => api.fakeRequestEnricher(request, { profileId: 'u_test_profile_123' })).toThrow(
        /must only be called on a fake request/
      );
    });
  });

  describe('audit.asScoped', () => {
    let auditLogger: AuditLogger;
    it('properly delegates to the service', () => {
      const request = httpServerMock.createKibanaRequest();
      auditLogger = api.audit.asScoped(request);
      auditLogger.log({ message: 'an event' });
      expect(auditService.asScoped).toHaveBeenCalledTimes(1);
      expect(auditService.asScoped).toHaveBeenCalledWith(request);
    });

    it('returns the result from the service', async () => {
      const request = httpServerMock.createKibanaRequest();
      auditLogger = api.audit.asScoped(request);
      auditLogger.log({ message: 'an event' });
      expect(auditService.asScoped(request).log).toHaveBeenCalledTimes(1);
      expect(auditService.asScoped(request).log).toHaveBeenCalledWith({ message: 'an event' });
    });
  });

  describe('authc.apiKeys', () => {
    it('properly delegates to the service', async () => {
      await authc.apiKeys.areAPIKeysEnabled();
      expect(authc.apiKeys.areAPIKeysEnabled).toHaveBeenCalledTimes(1);
    });

    it('returns the result from the service', async () => {
      authc.apiKeys.areAPIKeysEnabled.mockReturnValue(Promise.resolve(false));

      const areAPIKeysEnabled = await authc.apiKeys.areAPIKeysEnabled();

      expect(areAPIKeysEnabled).toBe(false);
    });
  });

  describe('authc.getRedactedSessionId', () => {
    it('properly delegates to session.getSID and redacts the result', async () => {
      const request = httpServerMock.createKibanaRequest();
      const fullSid = '1234567890abcdefghijklmno';
      session.getSID.mockResolvedValue(fullSid);

      const result = await api.authc.getRedactedSessionId(request);

      expect(session.getSID).toHaveBeenCalledTimes(1);
      expect(session.getSID).toHaveBeenCalledWith(request);
      expect(result).toBe(getPrintableSessionId(fullSid));
    });

    it('returns undefined when session.getSID resolves to undefined', async () => {
      const request = httpServerMock.createKibanaRequest();
      session.getSID.mockResolvedValue(undefined);

      const result = await api.authc.getRedactedSessionId(request);

      expect(result).toBeUndefined();
    });
  });

  describe('serviceAccounts.isEnabled', () => {
    const buildApiWithConfig = (config: Parameters<typeof buildSecurityApi>[0]['config']) =>
      buildSecurityApi({
        getAuthc: () => authc,
        getSession: () => session,
        getServiceAccounts: () => serviceAccounts,
        getOlsService: jest.fn(),
        getUiam: () => uiam,
        audit: auditService,
        config,
        license: licenseMock.create(),
        logger,
      });

    it('returns true when service accounts are enabled', () => {
      expect(
        buildApiWithConfig({ serviceAccounts: { enabled: true } }).serviceAccounts.isEnabled()
      ).toBe(true);
    });

    it('returns false when service accounts are disabled', () => {
      expect(
        buildApiWithConfig({ serviceAccounts: { enabled: false } }).serviceAccounts.isEnabled()
      ).toBe(false);
    });

    it('returns false when the setting is not available', () => {
      expect(buildApiWithConfig({}).serviceAccounts.isEnabled()).toBe(false);
    });
  });

  describe('authz.ols', () => {
    const buildApiWithOls = (enabled?: boolean, { licenseAvailable = true } = {}) => {
      const license = licenseMock.create();
      license.isLicenseAvailable.mockReturnValue(licenseAvailable);
      const scoped = scopedOlsServiceMock.create();
      const olsService = { asScoped: jest.fn().mockReturnValue(scoped) };
      const getOlsService = jest.fn().mockReturnValue(olsService);
      const securityApi = buildSecurityApi({
        getAuthc: () => authc,
        getSession: () => session,
        getServiceAccounts: () => serviceAccounts,
        getOlsService,
        getUiam: () => uiam,
        audit: auditService,
        config: enabled === undefined ? {} : { authz: { ols: { enabled } } },
        license,
        logger,
      });
      return { securityApi, getOlsService, olsService, scoped };
    };

    const getScopedOls = (securityApi: CoreSecurityDelegateContract) => {
      const ols = securityApi.authz.ols?.asScoped(httpServerMock.createKibanaRequest());
      if (!ols) {
        throw new Error('OLS is disabled.');
      }
      return ols;
    };

    it('is null when OLS is disabled in configuration', () => {
      expect(buildApiWithOls(false).securityApi.authz.ols).toBeNull();
    });

    it('is null when the setting is not available', () => {
      expect(buildApiWithOls().securityApi.authz.ols).toBeNull();
    });

    it('scopes the runtime lazily, with the request', () => {
      const { securityApi, getOlsService, olsService } = buildApiWithOls(true);
      expect(getOlsService).not.toHaveBeenCalled();

      const request = httpServerMock.createKibanaRequest();
      securityApi.authz.ols?.asScoped(request);

      expect(getOlsService).toHaveBeenCalledTimes(1);
      expect(olsService.asScoped).toHaveBeenCalledWith(request);
    });

    // Security can't tell yet whether security is enabled in Elasticsearch, so Core fails closed.
    it('returns nothing while Kibana has no license yet', () => {
      const { securityApi, getOlsService } = buildApiWithOls(true, { licenseAvailable: false });

      expect(securityApi.authz.ols?.asScoped(httpServerMock.createKibanaRequest())).toBeUndefined();
      expect(getOlsService).not.toHaveBeenCalled();
    });

    it.each([true, false])('reports whether the runtime enforces OLS (%s)', (enabled) => {
      const { securityApi, scoped } = buildApiWithOls(true);
      scoped.isEnabled.mockReturnValue(enabled);

      expect(getScopedOls(securityApi).enabled).toBe(enabled);
    });

    it('gives Core only the contract methods', () => {
      const ols = getScopedOls(buildApiWithOls(true).securityApi);

      expect(Object.keys(ols).sort()).toEqual([
        'authorizeObjectAccess',
        'enabled',
        'ensureObjectAccess',
        'filterVisible',
        'getPermissions',
        'getPrincipal',
        'getReadFilter',
        'validateInitialAcl',
      ]);
    });

    it('calls the runtime method with the same name and parameters', async () => {
      const { securityApi, scoped } = buildApiWithOls(true);
      const ols = getScopedOls(securityApi);

      const principal = { type: 'user' as const, id: 'u_owner' };
      scoped.getPrincipal.mockResolvedValue(principal);
      await expect(ols.getPrincipal()).resolves.toBe(principal);

      const permissionsParams = { type: 'widget', spaceId: 'default' };
      const decision: AclDecision = {
        state: 'absent',
        access: 'edit',
        isOwner: false,
        restricted: false,
        operations: new Set(['view']),
        operationsViaRecovery: new Set(),
      };
      scoped.getPermissions.mockResolvedValue(decision);
      await expect(ols.getPermissions(permissionsParams)).resolves.toBe(decision);
      expect(scoped.getPermissions).toHaveBeenCalledWith(permissionsParams);

      const accessParams = {
        type: 'widget',
        spaceId: 'default',
        operation: 'use',
        objects: [{ id: 'widget-1' }],
      };
      const decisions = new Map([['widget-1', { status: 'allowed' as const }]]);
      scoped.authorizeObjectAccess.mockResolvedValue(decisions);
      await expect(ols.authorizeObjectAccess(accessParams)).resolves.toBe(decisions);
      expect(scoped.authorizeObjectAccess).toHaveBeenCalledWith(accessParams);

      scoped.ensureObjectAccess.mockResolvedValue(undefined);
      await expect(ols.ensureObjectAccess(accessParams)).resolves.toBeUndefined();
      expect(scoped.ensureObjectAccess).toHaveBeenCalledWith(accessParams);

      const visibleParams = { type: 'widget', spaceId: 'default', objects: [{ id: 'widget-1' }] };
      const visible = [{ id: 'widget-1' }];
      scoped.filterVisible.mockResolvedValue(visible);
      await expect(ols.filterVisible(visibleParams)).resolves.toBe(visible);
      expect(scoped.filterVisible).toHaveBeenCalledWith(visibleParams);

      const readFilterParams = { type: 'widget', spaceIds: ['default'] };
      const readFilter = { match_all: {} };
      scoped.getReadFilter.mockResolvedValue(readFilter);
      await expect(ols.getReadFilter(readFilterParams)).resolves.toBe(readFilter);
      expect(scoped.getReadFilter).toHaveBeenCalledWith(readFilterParams);

      const initialAclParams = { type: 'widget', spaceId: 'default' };
      scoped.validateInitialAcl.mockResolvedValue(undefined);
      await expect(ols.validateInitialAcl(initialAclParams)).resolves.toBeUndefined();
      expect(scoped.validateInitialAcl).toHaveBeenCalledWith(initialAclParams);
    });

    it('rejects with the error of the runtime, unchanged', async () => {
      const { securityApi, scoped } = buildApiWithOls(true);
      const error = new AclChangeError('bad_request', 'No.');
      scoped.validateInitialAcl.mockRejectedValue(error);

      await expect(
        getScopedOls(securityApi).validateInitialAcl({ type: 'widget', spaceId: 'default' })
      ).rejects.toBe(error);
    });
  });

  describe('serviceAccounts.create', () => {
    const params = { name: 'nightshift-relay', roles: ['viewer'] };

    it('resolves the service lazily rather than at build time', () => {
      const getServiceAccounts = jest.fn().mockReturnValue(serviceAccounts);

      buildSecurityApi({
        getAuthc: () => authc,
        getSession: () => session,
        getServiceAccounts,
        getOlsService: jest.fn(),
        getUiam: () => uiam,
        audit: auditService,
        config: {},
        license: licenseMock.create(),
        logger,
      });

      expect(getServiceAccounts).not.toHaveBeenCalled();
    });

    it('properly delegates to the service', async () => {
      const request = httpServerMock.createKibanaRequest();

      await api.serviceAccounts.create(request, params);

      expect(serviceAccounts!.backend.create).toHaveBeenCalledTimes(1);
      expect(serviceAccounts!.backend.create).toHaveBeenCalledWith(request, params);
    });

    it('returns the result from the service', async () => {
      // Annotated, so a change to the contract shape fails here rather than sliding through:
      // passing an un-annotated variable to `mockResolvedValue` skips the excess-property check.
      const created: ServiceAccount = {
        id: 'service-account-id',
        name: 'nightshift-relay',
        roles: ['viewer'],
      };
      serviceAccounts!.backend.create.mockResolvedValue(created);

      await expect(
        api.serviceAccounts.create(httpServerMock.createKibanaRequest(), params)
      ).resolves.toBe(created);
    });

    it('throws when service accounts are not enabled', async () => {
      serviceAccounts = null;

      await expect(
        api.serviceAccounts.create(httpServerMock.createKibanaRequest(), params)
      ).rejects.toThrowErrorMatchingInlineSnapshot(`"Service accounts are not enabled"`);
    });
  });

  describe('serviceAccounts.delete', () => {
    const params = { force: false };

    it('properly delegates to the management service', async () => {
      const request = httpServerMock.createKibanaRequest();

      await expect(
        api.serviceAccounts.delete(request, 'service-account-id', params)
      ).resolves.toEqual({ deleted: true, warnings: [] });

      expect(serviceAccounts!.management.delete).toHaveBeenCalledWith(
        request,
        'service-account-id',
        params
      );
    });

    it('resolves with the blocking workloads when workloads are still bound to the account', async () => {
      const workload = {
        pluginId: 'alerting',
        workloadType: 'rule',
        workloadId: 'rule-1',
        displayName: 'rule-1',
      };
      serviceAccounts!.management.delete.mockResolvedValue({
        deleted: false,
        workloads: [workload],
      });

      await expect(
        api.serviceAccounts.delete(
          httpServerMock.createKibanaRequest(),
          'service-account-id',
          params
        )
      ).resolves.toEqual({ deleted: false, workloads: [workload] });
    });

    it('throws when service accounts are not enabled', async () => {
      serviceAccounts = null;

      await expect(
        api.serviceAccounts.delete(
          httpServerMock.createKibanaRequest(),
          'service-account-id',
          params
        )
      ).rejects.toThrowErrorMatchingInlineSnapshot(`"Service accounts are not enabled"`);
    });
  });

  describe('workload bindings', () => {
    // Mutations name a workload; reads and executions name the space it lives in as well.
    const WORKLOAD = { workloadType: 'rule', workloadId: 'rule-id' };
    const WORKLOAD_IN_SPACE = { ...WORKLOAD, spaceId: 'default' };

    it('delegates bindWorkload, forwarding the plugin id Core supplied', async () => {
      const request = httpServerMock.createKibanaRequest();
      const params = { serviceAccountId: 'service-account-id', ...WORKLOAD };

      await api.serviceAccounts.bindWorkload('alerting', request, params);

      expect(serviceAccounts!.workloads.bindWorkload).toHaveBeenCalledWith(
        'alerting',
        request,
        params
      );
    });

    it('delegates unbindWorkload', async () => {
      const request = httpServerMock.createKibanaRequest();

      await api.serviceAccounts.unbindWorkload('alerting', request, WORKLOAD);

      expect(serviceAccounts!.workloads.unbindWorkload).toHaveBeenCalledWith(
        'alerting',
        request,
        WORKLOAD
      );
    });

    it('delegates bulkUpdateWorkloadBindings and returns its results', async () => {
      const request = httpServerMock.createKibanaRequest();
      const changes = [{ op: 'unbind' as const, ...WORKLOAD }];
      const results = [{ ...WORKLOAD, op: 'unbind' as const, ok: true as const, removed: true }];
      serviceAccounts!.workloads.bulkUpdateWorkloadBindings.mockResolvedValue(results);

      await expect(
        api.serviceAccounts.bulkUpdateWorkloadBindings('alerting', request, changes)
      ).resolves.toBe(results);
      expect(serviceAccounts!.workloads.bulkUpdateWorkloadBindings).toHaveBeenCalledWith(
        'alerting',
        request,
        changes
      );
    });

    it('delegates getBinding and returns its result', async () => {
      const binding = { pluginId: 'alerting' } as never;
      serviceAccounts!.workloads.getBinding.mockResolvedValue(binding);

      await expect(
        api.serviceAccounts.getWorkloadBinding('alerting', WORKLOAD_IN_SPACE)
      ).resolves.toBe(binding);
      expect(serviceAccounts!.workloads.getBinding).toHaveBeenCalledWith(
        'alerting',
        WORKLOAD_IN_SPACE
      );
    });

    it('delegates getWorkloadServiceAccountSummary and returns its result', async () => {
      const summary = { id: 'ns/name', name: 'name', enabled: true, assumable: true };
      serviceAccounts!.workloads.getServiceAccountSummary.mockResolvedValue(summary);

      await expect(
        api.serviceAccounts.getWorkloadServiceAccountSummary('alerting', WORKLOAD_IN_SPACE)
      ).resolves.toBe(summary);
      expect(serviceAccounts!.workloads.getServiceAccountSummary).toHaveBeenCalledWith(
        'alerting',
        WORKLOAD_IN_SPACE
      );
    });

    it('delegates withScopedRequest, passing the callback through', async () => {
      const fn = jest.fn();

      await api.serviceAccounts.withScopedRequestForWorkload('alerting', WORKLOAD_IN_SPACE, fn);

      expect(serviceAccounts!.workloads.withScopedRequest).toHaveBeenCalledWith(
        'alerting',
        WORKLOAD_IN_SPACE,
        fn
      );
    });

    it.each([
      [
        'bindWorkload',
        () =>
          api.serviceAccounts.bindWorkload('alerting', httpServerMock.createKibanaRequest(), {
            serviceAccountId: 'sa',
            ...WORKLOAD,
          }),
      ],
      [
        'unbindWorkload',
        () =>
          api.serviceAccounts.unbindWorkload(
            'alerting',
            httpServerMock.createKibanaRequest(),
            WORKLOAD
          ),
      ],
      [
        'bulkUpdateWorkloadBindings',
        () =>
          api.serviceAccounts.bulkUpdateWorkloadBindings(
            'alerting',
            httpServerMock.createKibanaRequest(),
            [{ op: 'unbind', ...WORKLOAD }]
          ),
      ],
      [
        'getWorkloadBinding',
        () => api.serviceAccounts.getWorkloadBinding('alerting', WORKLOAD_IN_SPACE),
      ],
      [
        'getWorkloadServiceAccountSummary',
        () => api.serviceAccounts.getWorkloadServiceAccountSummary('alerting', WORKLOAD_IN_SPACE),
      ],
      [
        'withScopedRequestForWorkload',
        () =>
          api.serviceAccounts.withScopedRequestForWorkload(
            'alerting',
            WORKLOAD_IN_SPACE,
            jest.fn()
          ),
      ],
    ])('rejects %s when service accounts are not enabled', async (_name, invoke) => {
      serviceAccounts = null;

      await expect(invoke()).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Service accounts are not enabled"`
      );
    });
  });

  describe('config.uiam', () => {
    describe('when uiam is enabled', () => {
      beforeEach(() => {
        authc = authenticationServiceMock.createStart();
        auditService = auditServiceMock.create();
        session = sessionMock.create();
        api = buildSecurityApi({
          getAuthc: () => authc,
          getSession: () => session,
          getServiceAccounts: () => serviceAccounts,
          getOlsService: jest.fn(),
          getUiam: () => uiam,
          organizationId: 'org-1',
          audit: auditService,
          config: { uiam: { enabled: true } },
          license: licenseMock.create(),
          logger,
        });
      });

      it('should expose the uiam API', () => {
        expect(api.authc.apiKeys.uiam).not.toBeNull();
        expect(api.authc.apiKeys.uiam).toBeDefined();
      });

      it('should ask UIAM whether the user may read the organization billing details', async () => {
        const request = httpServerMock.createKibanaRequest();
        const check = {
          action: 'get',
          resource: { type: 'billing-details', organization_id: 'org-1' },
        };
        uiam.checkAuthorization.mockResolvedValue({
          permitted: true,
          checks: [{ ...check, permitted: true }],
        });

        await expect(api.authz.uiam!.canViewBillingDetails(request)).resolves.toBe(true);

        expect(uiam.checkAuthorization).toHaveBeenCalledTimes(1);
        expect(uiam.checkAuthorization).toHaveBeenCalledWith(request, [check]);
      });

      it('should report no billing access when UIAM denies the check', async () => {
        const request = httpServerMock.createKibanaRequest();
        uiam.checkAuthorization.mockResolvedValue({ permitted: false, checks: [] });

        await expect(api.authz.uiam!.canViewBillingDetails(request)).resolves.toBe(false);
      });

      it('should ask UIAM whether the user may invite members into the organization', async () => {
        const request = httpServerMock.createKibanaRequest();
        const check = {
          action: 'create',
          resource: { type: 'organization-invitation', organization_id: 'org-1' },
        };
        uiam.checkAuthorization.mockResolvedValue({
          permitted: true,
          checks: [{ ...check, permitted: true }],
        });

        await expect(api.authz.uiam!.canInviteOrganizationMembers(request)).resolves.toBe(true);

        expect(uiam.checkAuthorization).toHaveBeenCalledTimes(1);
        expect(uiam.checkAuthorization).toHaveBeenCalledWith(request, [check]);
      });

      it('should report no invitation access when UIAM denies the check', async () => {
        uiam.checkAuthorization.mockResolvedValue({ permitted: false, checks: [] });

        await expect(
          api.authz.uiam!.canInviteOrganizationMembers(httpServerMock.createKibanaRequest())
        ).resolves.toBe(false);
      });

      it.each(['canViewBillingDetails' as const, 'canInviteOrganizationMembers' as const])(
        '%s should fail without calling UIAM when no organization is configured',
        async (method) => {
          api = buildSecurityApi({
            getAuthc: () => authc,
            getSession: () => session,
            getServiceAccounts: () => serviceAccounts,
            getOlsService: jest.fn(),
            getUiam: () => uiam,
            audit: auditService,
            config: { uiam: { enabled: true } },
            license: licenseMock.create(),
            logger,
          });

          await expect(
            api.authz.uiam![method](httpServerMock.createKibanaRequest())
          ).rejects.toThrow(
            'Cloud organization access cannot be checked because Kibana is not configured with a Cloud organization.'
          );
          expect(uiam.checkAuthorization).not.toHaveBeenCalled();
        }
      );

      it('should fail the billing access check until the UIAM service is available', async () => {
        api = buildSecurityApi({
          getAuthc: () => authc,
          getSession: () => session,
          getServiceAccounts: () => serviceAccounts,
          getOlsService: jest.fn(),
          getUiam: () => {
            throw new Error('UIAM service is not available.');
          },
          organizationId: 'org-1',
          audit: auditService,
          config: { uiam: { enabled: true } },
          license: licenseMock.create(),
          logger,
        });

        await expect(
          api.authz.uiam!.canViewBillingDetails(httpServerMock.createKibanaRequest())
        ).rejects.toThrow('UIAM service is not available.');
      });

      it('should ask the UIAM service for the ephemeral token headers of the request', async () => {
        const request = httpServerMock.createKibanaRequest();
        const headers = {
          authorization: 'Bearer essu_ephemeral-token',
          'x-client-authentication': 'Assertion some-assertion',
        };
        uiam.getEphemeralTokenHeaders.mockResolvedValue(headers);

        await expect(api.authc.uiam!.getEphemeralTokenHeaders(request)).resolves.toBe(headers);
        expect(uiam.getEphemeralTokenHeaders).toHaveBeenCalledTimes(1);
        expect(uiam.getEphemeralTokenHeaders).toHaveBeenCalledWith(request);
      });

      it('should fail to get the ephemeral token headers until the UIAM service is available', async () => {
        api = buildSecurityApi({
          getAuthc: () => authc,
          getSession: () => session,
          getServiceAccounts: () => serviceAccounts,
          getOlsService: jest.fn(),
          getUiam: () => {
            throw new Error('UIAM service is not available.');
          },
          organizationId: 'org-1',
          audit: auditService,
          config: { uiam: { enabled: true } },
          license: licenseMock.create(),
          logger,
        });

        await expect(
          api.authc.uiam!.getEphemeralTokenHeaders(httpServerMock.createKibanaRequest())
        ).rejects.toThrow('UIAM service is not available.');
      });

      it('should properly delegate grant to the service', async () => {
        const request = httpServerMock.createKibanaRequest();
        const grantParams = {
          name: 'test-key',
          expiration: '1d',
        };

        await api.authc.apiKeys.uiam!.grant(request, grantParams);

        expect(authc.apiKeys.uiam!.grant).toHaveBeenCalledTimes(1);
        expect(authc.apiKeys.uiam!.grant).toHaveBeenCalledWith(request, grantParams);
      });

      it('should properly delegate grantOrClone to the service', async () => {
        const request = httpServerMock.createKibanaRequest();
        const grantOrCloneParams = { name: 'test-key' };

        await api.authc.apiKeys.uiam!.grantOrClone(request, grantOrCloneParams);

        expect(authc.apiKeys.uiam!.grantOrClone).toHaveBeenCalledTimes(1);
        expect(authc.apiKeys.uiam!.grantOrClone).toHaveBeenCalledWith(request, grantOrCloneParams);
        expect(authc.apiKeys.uiam!.grant).not.toHaveBeenCalled();
      });

      it('should properly delegate invalidate to the service', async () => {
        const request = httpServerMock.createKibanaRequest();
        const invalidateParams = {
          id: 'key-id-1',
        };

        await api.authc.apiKeys.uiam!.invalidate(request, invalidateParams);

        expect(authc.apiKeys.uiam!.invalidate).toHaveBeenCalledTimes(1);
        expect(authc.apiKeys.uiam!.invalidate).toHaveBeenCalledWith(request, invalidateParams);
      });

      it('should properly delegate getInternalCallerAttestationHeaders to the service', () => {
        const attestationHeaders = { 'x-some-attestation': 'some-attestation' };
        jest
          .mocked(authc.apiKeys.uiam!.getInternalCallerAttestationHeaders)
          .mockReturnValue(attestationHeaders);

        const credential = new HTTPAuthorizationHeader('Bearer', 'essu_one');
        expect(api.authc.apiKeys.uiam!.getInternalCallerAttestationHeaders(credential)).toBe(
          attestationHeaders
        );
        expect(authc.apiKeys.uiam!.getInternalCallerAttestationHeaders).toHaveBeenCalledTimes(1);
        expect(authc.apiKeys.uiam!.getInternalCallerAttestationHeaders).toHaveBeenCalledWith(
          credential
        );
      });

      it('should properly delegate isOwnClientAuthentication to the service', () => {
        jest.mocked(authc.apiKeys.uiam!.isOwnClientAuthentication).mockReturnValue(true);

        expect(api.authc.apiKeys.uiam!.isOwnClientAuthentication('kibana-shared-secret')).toBe(
          true
        );
        expect(authc.apiKeys.uiam!.isOwnClientAuthentication).toHaveBeenCalledTimes(1);
        expect(authc.apiKeys.uiam!.isOwnClientAuthentication).toHaveBeenCalledWith(
          'kibana-shared-secret'
        );
      });

      it('should properly delegate isExternalApiKey to the service', () => {
        jest.mocked(authc.apiKeys.uiam!.isExternalApiKey).mockReturnValue(true);
        const request = httpServerMock.createKibanaRequest();

        expect(api.authc.apiKeys.uiam!.isExternalApiKey(request)).toBe(true);
        expect(authc.apiKeys.uiam!.isExternalApiKey).toHaveBeenCalledTimes(1);
        expect(authc.apiKeys.uiam!.isExternalApiKey).toHaveBeenCalledWith(request);
      });
    });

    describe('when uiam is disabled', () => {
      beforeEach(() => {
        authc = authenticationServiceMock.createStart();
        auditService = auditServiceMock.create();
        session = sessionMock.create();
        api = buildSecurityApi({
          getAuthc: () => authc,
          getSession: () => session,
          getServiceAccounts: () => serviceAccounts,
          getOlsService: jest.fn(),
          getUiam: () => uiam,
          audit: auditService,
          config: { uiam: { enabled: false } },
          license: licenseMock.create(),
          logger,
        });
      });

      it('should set uiam to null', () => {
        expect(api.authc.apiKeys.uiam).toBeNull();
        expect(api.authc.uiam).toBeNull();
        expect(api.authz.uiam).toBeNull();
      });
    });

    describe('when uiam config is not provided', () => {
      beforeEach(() => {
        authc = authenticationServiceMock.createStart();
        auditService = auditServiceMock.create();
        session = sessionMock.create();
        api = buildSecurityApi({
          getAuthc: () => authc,
          getSession: () => session,
          getServiceAccounts: () => serviceAccounts,
          getOlsService: jest.fn(),
          getUiam: () => uiam,
          audit: auditService,
          config: {},
          license: licenseMock.create(),
          logger,
        });
      });

      it('should set uiam to null', () => {
        expect(api.authc.apiKeys.uiam).toBeNull();
        expect(api.authc.uiam).toBeNull();
        expect(api.authz.uiam).toBeNull();
      });
    });
  });
});

describe('buildUserProfileApi', () => {
  let userProfile: ReturnType<typeof userProfileServiceMock.createStart>;
  let api: CoreUserProfileDelegateContract;

  beforeEach(() => {
    userProfile = userProfileServiceMock.createStart();
    api = buildUserProfileApi({ getUserProfile: () => userProfile });
  });

  describe('getCurrent', () => {
    it('properly delegates to the service', async () => {
      const request = httpServerMock.createKibanaRequest();
      await api.getCurrent({ request, dataPath: 'dataPath' });

      expect(userProfile.getCurrent).toHaveBeenCalledTimes(1);
      expect(userProfile.getCurrent).toHaveBeenCalledWith({ request, dataPath: 'dataPath' });
    });

    it('returns the result from the service', async () => {
      const request = httpServerMock.createKibanaRequest();

      userProfile.getCurrent.mockResolvedValue(null);

      const returnValue = await api.getCurrent({ request, dataPath: 'dataPath' });

      expect(returnValue).toBe(null);
    });
  });

  describe('getCurrentProfileId', () => {
    it('properly delegates to the service', async () => {
      const request = httpServerMock.createKibanaRequest();
      await api.getCurrentProfileId({ request });

      expect(userProfile.getCurrentProfileId).toHaveBeenCalledTimes(1);
      expect(userProfile.getCurrentProfileId).toHaveBeenCalledWith({ request });
    });

    it('returns the result from the service', async () => {
      const request = httpServerMock.createKibanaRequest();

      userProfile.getCurrentProfileId.mockResolvedValue('some-uid');

      const returnValue = await api.getCurrentProfileId({ request });

      expect(returnValue).toBe('some-uid');
    });
  });

  describe('bulkGet', () => {
    it('properly delegates to the service', async () => {
      const uids = new Set(['foo', 'bar']);
      await api.bulkGet({ uids, dataPath: 'dataPath' });

      expect(userProfile.bulkGet).toHaveBeenCalledTimes(1);
      expect(userProfile.bulkGet).toHaveBeenCalledWith({ uids, dataPath: 'dataPath' });
    });

    it('returns the result from the service', async () => {
      userProfile.bulkGet.mockResolvedValue([]);

      const returnValue = await api.bulkGet({ uids: new Set(), dataPath: 'dataPath' });

      expect(returnValue).toEqual([]);
    });
  });

  describe('suggest', () => {
    it('properly delegates to the service', async () => {
      await api.suggest({ name: 'foo' });

      expect(userProfile.suggest).toHaveBeenCalledTimes(1);
      expect(userProfile.suggest).toHaveBeenCalledWith({ name: 'foo' });
    });

    it('returns the result from the service', async () => {
      userProfile.suggest.mockResolvedValue([]);

      const returnValue = await api.suggest({ name: 'foo' });

      expect(returnValue).toEqual([]);
    });
  });

  describe('update', () => {
    it('properly delegates to the service', async () => {
      const updated = { foo: 'bar' };
      await api.update('foo', updated as unknown as UserProfileData);

      expect(userProfile.update).toHaveBeenCalledTimes(1);
      expect(userProfile.update).toHaveBeenCalledWith('foo', updated);
    });
  });
});
