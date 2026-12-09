/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  CoreOlsService,
  CoreScopedOlsService,
  CoreSecurityDelegateHandle,
  CoreServiceAccountsService,
  ResolvedServiceAccountWorkload,
  ServiceAccountBoundWorkloadRef,
  SecurityServiceSetup,
  SecurityServiceStart,
  SecurityRequestHandlerContext,
  UiamAssertionSigner,
  UiamClientAuthenticationContext,
} from '@kbn/core-security-server';
import type {
  InternalSecurityServiceSetup,
  InternalSecurityServiceStart,
} from '@kbn/core-security-server-internal';
import { createCoreUiamService } from '@kbn/core-security-server-internal';
import { apiKeysMock } from './api_keys.mock';
import { auditServiceMock, type MockedAuditService } from './audit.mock';
import type { MockAuthenticatedUserProps } from '@kbn/core-security-common/mocks';
import { mockAuthenticatedUser } from '@kbn/core-security-common/mocks';
import { lazyObject } from '@kbn/lazy-object';

const createServiceAccountsStartMock = (): jest.MockedObjectDeep<CoreServiceAccountsService> =>
  lazyObject({
    isEnabled: jest.fn().mockReturnValue(false),
    create: jest.fn(),
    delete: jest.fn(),
    bindWorkload: jest.fn(),
    unbindWorkload: jest.fn(),
    bulkUpdateWorkloadBindings: jest.fn().mockResolvedValue([]),
    getWorkloadBinding: jest.fn().mockResolvedValue(null),
    getWorkloadServiceAccountSummary: jest.fn().mockResolvedValue(null),
    withScopedRequestForWorkload: jest.fn(),
  });

const createDelegateHandleMock = (): jest.MockedObjectDeep<CoreSecurityDelegateHandle> =>
  lazyObject({
    serviceAccounts: lazyObject({
      getWorkloadTypeName: jest.fn().mockReturnValue(undefined),
      resolveBoundWorkloads: jest
        .fn()
        .mockImplementation(
          async (
            bindings: ReadonlyArray<ServiceAccountBoundWorkloadRef>
          ): Promise<ResolvedServiceAccountWorkload[]> =>
            bindings.map(() => ({ status: 'unknown' }))
        ),
    }),
  });

const createSetupMock = () => {
  const mock: jest.Mocked<SecurityServiceSetup> = lazyObject({
    registerSecurityDelegate: jest.fn().mockImplementation(createDelegateHandleMock),
    acquireFakeRequestEnricher: jest.fn().mockReturnValue(jest.fn()),
    fips: { isEnabled: jest.fn() },
    serviceAccounts: lazyObject({
      registerWorkloadType: jest.fn(),
    }),
  });

  return mock;
};

// Start contracts default to `authz.ols: null`, which means OLS is disabled in configuration. Tests
// that need OLS assign `createOls()`. Its scoped service is enabled and refuses nothing until a test
// mocks a decision.
const createScopedOlsMock = (): jest.Mocked<CoreScopedOlsService> => ({
  enabled: true,
  getPrincipal: jest.fn().mockResolvedValue(undefined),
  getPermissions: jest.fn(),
  authorizeObjectAccess: jest.fn().mockResolvedValue(new Map()),
  ensureObjectAccess: jest.fn().mockResolvedValue(undefined),
  filterVisible: jest.fn().mockImplementation(async ({ objects }) => objects),
  getReadFilter: jest.fn().mockResolvedValue(undefined),
  validateInitialAcl: jest.fn().mockResolvedValue(undefined),
});

const createOlsMock = (): jest.MockedObjectDeep<CoreOlsService> => ({
  asScoped: jest.fn().mockImplementation(createScopedOlsMock),
});

export type SecurityStartMock = jest.MockedObjectDeep<Omit<SecurityServiceStart, 'audit'>> & {
  audit: MockedAuditService;
};

const createStartMock = (): SecurityStartMock => {
  const mock = lazyObject({
    authc: lazyObject({
      getCurrentUser: jest.fn(),
      getPrincipal: jest.fn(),
      getRedactedSessionId: jest.fn().mockResolvedValue(undefined),
      apiKeys: apiKeysMock.create(),
    }),
    authz: lazyObject({
      uiam: lazyObject({
        canViewBillingDetails: jest.fn().mockResolvedValue(false),
        canInviteOrganizationMembers: jest.fn().mockResolvedValue(false),
      }),
      ols: null,
    }),
    audit: auditServiceMock.create(),
    serviceAccounts: createServiceAccountsStartMock(),
  });

  return mock;
};

const MOCK_UIAM_ASSERTION_PREFIX = 'Assertion mock-assertion-for';

const mockUiamAssertionSigner: UiamAssertionSigner = {
  subject: 'spiffe://kibana.mock',
  sign: (credential) => `${MOCK_UIAM_ASSERTION_PREFIX}(${credential.toString()})`,
  isOwnAssertion: (headerValue) => headerValue.startsWith(`${MOCK_UIAM_ASSERTION_PREFIX}(`),
};

const uiamClientAuthenticationContext: UiamClientAuthenticationContext = Object.freeze({
  signer: Object.freeze(mockUiamAssertionSigner),
  attestationKey: Buffer.from('mock-uiam-attestation-key-for-tests'),
});

const createInternalSetupMock = () => {
  // Back the mock with the real CoreUiamService so tests exercise the actual attach/attestation
  // logic, wrap the method in a jest.fn so callers can still spy on / override it.
  const uiam = createCoreUiamService(uiamClientAuthenticationContext);
  const mock: jest.Mocked<InternalSecurityServiceSetup> = lazyObject({
    registerSecurityDelegate: jest.fn().mockImplementation(createDelegateHandleMock),
    acquireFakeRequestEnricher: jest.fn().mockReturnValue(jest.fn()),
    fips: { isEnabled: jest.fn() },
    serviceAccounts: lazyObject({
      registerWorkloadType: jest.fn(),
    }),
    uiam: {
      getElasticsearchClientAuthentication: jest.fn(uiam.getElasticsearchClientAuthentication),
    },
  });

  return mock;
};

export type InternalSecurityStartMock = jest.MockedObjectDeep<
  Omit<InternalSecurityServiceStart, 'audit'>
> & {
  audit: MockedAuditService;
};

const createInternalStartMock = (): InternalSecurityStartMock => {
  const mock = lazyObject({
    authc: lazyObject({
      getCurrentUser: jest.fn(),
      getPrincipal: jest.fn(),
      getRedactedSessionId: jest.fn().mockResolvedValue(undefined),
      apiKeys: apiKeysMock.create(),
    }),
    authz: lazyObject({
      uiam: lazyObject({
        canViewBillingDetails: jest.fn().mockResolvedValue(false),
        canInviteOrganizationMembers: jest.fn().mockResolvedValue(false),
      }),
      ols: null,
    }),
    audit: auditServiceMock.create(),
    serviceAccounts: lazyObject({
      asScopedToPlugin: jest.fn().mockImplementation(createServiceAccountsStartMock),
    }),
  });

  return mock;
};

const createServiceMock = () => {
  const mock = lazyObject({
    setup: jest.fn().mockReturnValue(createSetupMock()),
    start: jest.fn().mockReturnValue(createStartMock()),
    stop: jest.fn(),
  });

  return mock;
};

const createRequestHandlerContextMock = () => {
  const mock: jest.MockedObjectDeep<SecurityRequestHandlerContext> = lazyObject({
    authc: lazyObject({
      getCurrentUser: jest.fn(),
      getPrincipal: jest.fn(),
      apiKeys: lazyObject({
        areAPIKeysEnabled: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        validate: jest.fn(),
        invalidate: jest.fn(),
        uiam: {
          grant: jest.fn(),
          grantOrClone: jest.fn(),
          invalidate: jest.fn(),
          convert: jest.fn(),
        },
      }),
    }),
    authz: lazyObject({
      uiam: lazyObject({
        canViewBillingDetails: jest.fn().mockResolvedValue(false),
        canInviteOrganizationMembers: jest.fn().mockResolvedValue(false),
      }),
    }),
    audit: lazyObject({
      logger: lazyObject({
        log: jest.fn(),
        enabled: true,
        includeSavedObjectNames: false,
      }),
    }),
  });
  return mock;
};

export const securityServiceMock = {
  create: createServiceMock,
  createSetup: createSetupMock,
  createServiceAccounts: createServiceAccountsStartMock,
  createOls: createOlsMock,
  createScopedOls: createScopedOlsMock,
  createDelegateHandle: createDelegateHandleMock,
  createStart: createStartMock,
  createInternalSetup: createInternalSetupMock,
  createInternalStart: createInternalStartMock,
  createRequestHandlerContext: createRequestHandlerContextMock,
  createMockAuthenticatedUser: (props: MockAuthenticatedUserProps = {}) =>
    mockAuthenticatedUser(props),
  uiamClientAuthenticationContext,
};
