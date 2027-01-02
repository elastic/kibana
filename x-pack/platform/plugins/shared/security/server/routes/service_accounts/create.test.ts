/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';

import type { RequestHandler, RouteConfig } from '@kbn/core/server';
import { kibanaResponseFactory } from '@kbn/core/server';
import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { HTTPAuthorizationHeader } from '@kbn/core-security-server';
import type {
  CheckPrivileges,
  CheckPrivilegesWithRequest,
} from '@kbn/security-plugin-types-server';
import { USER_AVATAR_MAX_INITIALS_CODE_UNITS } from '@kbn/user-profile-components/server';

import { defineCreateServiceAccountRoute } from './create';
import {
  getCreateServiceAccountBodySchema,
  getCreateServiceAccountMaxBodyBytes,
  getServiceAccountRoleLimits,
} from './schemas';
import { licenseMock } from '../../../common/licensing/index.mock';
import {
  SERVICE_ACCOUNT_DESCRIPTION_MAX_LENGTH,
  SERVICE_ACCOUNT_NAME_MAX_LENGTH,
} from '../../../common/service_accounts';
import { auditServiceMock } from '../../audit/mocks';
import {
  ES_SERVICE_ACCOUNT_ROLE_LIMITS,
  UIAM_SERVICE_ACCOUNT_ROLE_LIMITS,
} from '../../service_accounts';
import type { ServiceAccountsServiceStart } from '../../service_accounts';
import { serviceAccountsServiceMock } from '../../service_accounts/service_accounts_service.mock';
import { UiamServiceAccounts } from '../../service_accounts/uiam_service_accounts';
import { uiamServiceMock } from '../../uiam/uiam_service.mock';
import { routeDefinitionParamsMock } from '../index.mock';

const enabledConfig = { serviceAccounts: { enabled: true } };

const requestBody = { name: 'nightshift-relay', roles: ['viewer'] };

const serviceAccount = { id: 'service-account-id', name: 'nightshift-relay', roles: ['viewer'] };

describe('Create service account route', () => {
  function getMockContext(
    licenseCheckResult: { state: string; message?: string } = { state: 'valid' }
  ) {
    return coreMock.createCustomRequestHandlerContext({
      core: coreMock.createRequestHandlerContext(),
      licensing: { license: { check: jest.fn().mockReturnValue(licenseCheckResult) } },
    });
  }

  function setup(
    options: {
      serviceAccounts?: ServiceAccountsServiceStart | null;
      serverless?: boolean;
    } = {}
  ) {
    const mockRouteDefinitionParams = routeDefinitionParamsMock.create(
      options.serverless === false ? {} : enabledConfig,
      {
        serverless: options.serverless ?? true,
      }
    );

    const serviceAccountsMock =
      'serviceAccounts' in options
        ? (options.serviceAccounts ?? null)
        : serviceAccountsServiceMock.createStart();
    mockRouteDefinitionParams.getServiceAccountsService.mockReturnValue(serviceAccountsMock);

    mockRouteDefinitionParams.buildFlavor =
      options.serverless === false ? 'traditional' : 'serverless';

    defineCreateServiceAccountRoute(mockRouteDefinitionParams);

    const [routeConfig, handler] = mockRouteDefinitionParams.router.post.mock.calls.find(
      ([{ path }]) => path === '/internal/security/service_account'
    )!;

    return {
      routeConfig: routeConfig as RouteConfig<any, any, any, 'post'>,
      routeHandler: handler as RequestHandler<any, any, any, any>,
      serviceAccounts: serviceAccountsMock as jest.MockedObjectDeep<ServiceAccountsServiceStart>,
    };
  }

  const callRoute = (
    routeHandler: RequestHandler<any, any, any, any>,
    context = getMockContext(),
    request = httpServerMock.createKibanaRequest({ body: requestBody })
  ) => routeHandler(context, request, kibanaResponseFactory);

  describe('route registration', () => {
    it('registers an internal route that delegates authorization to UIAM', () => {
      const { routeConfig } = setup();

      expect(routeConfig.path).toBe('/internal/security/service_account');
      expect(routeConfig.options?.access).toBe('internal');
      expect(routeConfig.security?.authz).toEqual({
        enabled: false,
        reason:
          'This route delegates authorization to the service account provider: UIAM via the ' +
          "forwarded access token, or Elasticsearch via the caller's `manage_security` cluster privilege",
      });
    });

    it('bounds the request body size', () => {
      const { routeConfig } = setup();

      expect(routeConfig.options?.body?.maxBytes).toBeGreaterThan(0);
    });
  });

  it('returns result of license checker', async () => {
    const { routeHandler } = setup();

    const response = await callRoute(
      routeHandler,
      getMockContext({ state: 'invalid', message: 'test forbidden message' })
    );

    expect(response.status).toBe(403);
    expect(response.payload).toEqual({ message: 'test forbidden message' });
  });

  it('creates the service account on behalf of the request and returns it', async () => {
    const { routeHandler, serviceAccounts } = setup();
    serviceAccounts.backend.create.mockResolvedValue(serviceAccount);

    const response = await callRoute(routeHandler);

    expect(response.status).toBe(200);
    expect(response.payload).toEqual(serviceAccount);
    expect(serviceAccounts.backend.create).toHaveBeenCalledTimes(1);
    expect(serviceAccounts.backend.create).toHaveBeenCalledWith(
      expect.objectContaining({ body: requestBody }),
      requestBody
    );
  });

  it('returns 404 when the feature is disabled', async () => {
    const { routeHandler } = setup({ serviceAccounts: null });
    const response = await callRoute(routeHandler);
    expect(response.status).toBe(404);
    expect(response.payload).toEqual({
      message: 'Service accounts are not available: the feature is disabled',
    });
  });

  it('delegates to whichever backend is selected outside serverless', async () => {
    const { routeHandler, serviceAccounts } = setup({ serverless: false });
    serviceAccounts.backend.create.mockResolvedValue(serviceAccount);

    const response = await callRoute(routeHandler);

    expect(response.status).toBe(200);
    expect(response.payload).toEqual(serviceAccount);
  });

  it.each([400, 401, 403, 501])('preserves backend status %s', async (statusCode) => {
    const { routeHandler, serviceAccounts } = setup();
    serviceAccounts.backend.create.mockRejectedValue(
      Boom.boomify(new Error('backend error'), { statusCode })
    );
    expect((await callRoute(routeHandler)).status).toBe(statusCode);
  });

  it('reproduces the upstream status code when creation fails', async () => {
    const { routeHandler, serviceAccounts } = setup();
    serviceAccounts.backend.create.mockRejectedValue(
      Boom.conflict('Project has reached its service account limit')
    );

    const response = await callRoute(routeHandler);

    expect(response.status).toBe(409);
  });

  describe.each([
    ['serverless', true, 'UIAM', UIAM_SERVICE_ACCOUNT_ROLE_LIMITS],
    ['traditional', false, 'Elasticsearch', ES_SERVICE_ACCOUNT_ROLE_LIMITS],
  ] as const)('role limits on a %s build', (buildFlavor, serverless, backendName, limits) => {
    const { maxRoles, maxRoleNameLength } = limits;
    const schema = getCreateServiceAccountBodySchema(limits);
    const distinctRoles = (count: number) => Array.from({ length: count }, (_, i) => `role-${i}`);

    // The build flavor fixes the backend, so the route holds requests to that backend's limits
    // rather than to the larger of the two.
    it(`uses the ${backendName} backend's limits`, () => {
      expect(getServiceAccountRoleLimits(buildFlavor)).toBe(limits);
    });

    it(`accepts ${maxRoles} roles and rejects one more`, () => {
      expect(schema.safeParse({ ...requestBody, roles: distinctRoles(maxRoles) }).success).toBe(
        true
      );
      const result = schema.safeParse({ ...requestBody, roles: distinctRoles(maxRoles + 1) });
      expect(result.success).toBe(false);
      expect(result.error!.issues.map(({ path }) => path.join('.'))).toContain('roles');
    });

    // The server contract drops duplicates before counting too, so both entry points agree.
    it('counts distinct roles, dropping duplicates first', () => {
      const roles = distinctRoles(maxRoles);

      expect(schema.parse({ ...requestBody, roles: [...roles, roles[0]] })).toEqual({
        ...requestBody,
        roles,
      });
    });

    it(`accepts role names up to ${maxRoleNameLength} characters and rejects longer ones`, () => {
      expect(
        schema.safeParse({ ...requestBody, roles: ['a'.repeat(maxRoleNameLength)] }).success
      ).toBe(true);
      const result = schema.safeParse({
        ...requestBody,
        roles: ['a'.repeat(maxRoleNameLength + 1)],
      });
      expect(result.success).toBe(false);
      expect(result.error!.issues.map(({ path }) => path.join('.'))).toContain('roles.0');
    });

    // A 413 carries no field-level message, so the largest body that the schema accepts must fit.
    // It must fit even when every role name is padded with quotes and every description character
    // is a control character, which JSON escapes. The initials are a control character followed by
    // zero-width joiners, which makes two graphemes of 64 code units in all.
    it('fits the largest valid body within the body size limit', () => {
      const { routeConfig } = setup({ serverless });
      const body = {
        name: 'a'.repeat(SERVICE_ACCOUNT_NAME_MAX_LENGTH),
        roles: Array.from({ length: maxRoles }, (_, i) => `${i}`.padEnd(maxRoleNameLength, '"')),
        description: '\u0001'.repeat(SERVICE_ACCOUNT_DESCRIPTION_MAX_LENGTH),
        initials: `\u0001${'\u200d'.repeat(USER_AVATAR_MAX_INITIALS_CODE_UNITS - 1)}`,
        color: '#abcdef',
      };

      expect(routeConfig.options?.body?.maxBytes).toBe(getCreateServiceAccountMaxBodyBytes(limits));
      expect(schema.safeParse(body).success).toBe(true);
      expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThanOrEqual(
        routeConfig.options!.body!.maxBytes!
      );
    });
  });

  describe('UIAM creation credentials', () => {
    const setupUiam = () => {
      const uiam = uiamServiceMock.create();
      uiam.createServiceAccount.mockResolvedValue({
        ...serviceAccount,
        type: 'organization',
        scope: 'project',
        organization_id: 'organization-id',
        project_type: 'security',
        project_id: 'project-id',
        role_assignments: {},
        assumable_by: [],
      });
      const license = licenseMock.create();
      license.isEnabled.mockReturnValue(true);
      const checkPrivileges: jest.Mocked<CheckPrivileges> = {
        atSpace: jest.fn(),
        atSpaces: jest.fn(),
        globally: jest.fn().mockResolvedValue({
          hasAllRequested: true,
          username: 'elastic',
          privileges: {
            kibana: [],
            elasticsearch: {
              cluster: [{ privilege: 'manage_security', authorized: true }],
              index: {},
            },
          },
        }),
      };
      const checkPrivilegesWithRequest: jest.MockedFunction<CheckPrivilegesWithRequest> = jest
        .fn()
        .mockReturnValue(checkPrivileges);
      const backend = new UiamServiceAccounts({
        logger: loggingSystemMock.createLogger(),
        requestLifetimeMs: 600_000,
        license,
        uiam,
        checkPrivilegesWithRequest,
        audit: auditServiceMock.create(),
        getCurrentUser: () => null,
        cloudProjectContext: {
          organizationId: 'organization-id',
          projectId: 'project-id',
          projectType: 'security',
        },
      });
      const { routeHandler } = setup({
        serviceAccounts: { ...serviceAccountsServiceMock.createStart(), backend },
      });

      return { routeHandler, uiam, checkPrivilegesWithRequest, checkPrivileges };
    };

    it.each(['Bearer essu_user_session', 'ApiKey essu_key'])(
      'creates an account with %s',
      async (authorization) => {
        const { routeHandler, uiam, checkPrivilegesWithRequest, checkPrivileges } = setupUiam();
        const request = httpServerMock.createKibanaRequest({
          body: requestBody,
          headers: { authorization },
        });

        const response = await callRoute(routeHandler, undefined, request);

        expect(response.status).toBe(200);
        expect(response.payload).toEqual(serviceAccount);
        expect(checkPrivilegesWithRequest).toHaveBeenCalledWith(request);
        expect(checkPrivileges.globally).toHaveBeenCalledWith({
          elasticsearch: { cluster: ['manage_security'], index: {} },
        });
        expect(uiam.createServiceAccount).toHaveBeenCalledWith(
          HTTPAuthorizationHeader.parseFromRequest(request),
          expect.objectContaining({ name: requestBody.name }),
          undefined
        );
      }
    );

    it('returns a 400 for an Elasticsearch API key before checking privileges', async () => {
      const { routeHandler, uiam, checkPrivilegesWithRequest } = setupUiam();
      const request = httpServerMock.createKibanaRequest({
        body: requestBody,
        headers: { authorization: 'ApiKey a2V5LWlkOnNlY3JldA==' },
      });

      const response = await callRoute(routeHandler, undefined, request);

      expect(response.status).toBe(400);
      expect(response.payload).toMatchObject({
        message: 'Provided credential is not compatible with UIAM',
      });
      expect(checkPrivilegesWithRequest).not.toHaveBeenCalled();
      expect(uiam.createServiceAccount).not.toHaveBeenCalled();
    });
  });

  describe('body schema', () => {
    const createServiceAccountBodySchema = getCreateServiceAccountBodySchema(
      UIAM_SERVICE_ACCOUNT_ROLE_LIMITS
    );

    const issuesFor = (body: unknown) => {
      const result = createServiceAccountBodySchema.safeParse(body);
      expect(result.success).toBe(false);
      return result.error!.issues;
    };

    const issuePathsFor = (body: unknown) => issuesFor(body).map((issue) => issue.path.join('.'));

    it('accepts a name and roles', () => {
      expect(createServiceAccountBodySchema.parse(requestBody)).toEqual(requestBody);
    });

    it('accepts a description and trims it', () => {
      expect(
        createServiceAccountBodySchema.parse({
          ...requestBody,
          description: ' Relays the nightshift alerts. ',
        })
      ).toEqual({ ...requestBody, description: 'Relays the nightshift alerts.' });
    });

    it('accepts initials and a color, and trims both', () => {
      expect(
        createServiceAccountBodySchema.parse({
          ...requestBody,
          initials: ' NR ',
          color: ' #abc ',
        })
      ).toEqual({ ...requestBody, initials: 'NR', color: '#abc' });
    });

    it('treats blank initials and a blank color as none', () => {
      expect(createServiceAccountBodySchema.parse({ ...requestBody, initials: '  ' })).toEqual({
        ...requestBody,
        initials: undefined,
      });
      expect(
        createServiceAccountBodySchema.parse({ ...requestBody, initials: '', color: '' })
      ).toEqual({ ...requestBody, initials: undefined, color: undefined });
      expect(createServiceAccountBodySchema.parse({ ...requestBody, color: '   ' })).toEqual({
        ...requestBody,
        color: undefined,
      });
    });

    it('names the `initials` field when they hold more than two characters', () => {
      expect(issuePathsFor({ ...requestBody, initials: 'NRX' })).toEqual(['initials']);
    });

    it('names the `color` field when it is not a hex color', () => {
      expect(issuePathsFor({ ...requestBody, color: 'red' })).toEqual(['color']);
    });

    // Every account is created with explicit roles; there is no "same as me" default.
    it('rejects an omitted `roles`', () => {
      expect(issuePathsFor({ name: 'nightshift-relay' })).toContain('roles');
    });

    it('rejects an empty `roles`', () => {
      expect(issuePathsFor({ ...requestBody, roles: [] })).toContain('roles');
    });

    it('rejects unknown fields, so callers cannot smuggle in `assumable_by`', () => {
      expect(issuesFor({ ...requestBody, assumable_by: [{ type: 'kibana' }] })).toEqual([
        expect.objectContaining({ code: 'unrecognized_keys', keys: ['assumable_by'] }),
      ]);
    });

    // Callers choose roles through `roles`; the UIAM role assignments model is Kibana's to build.
    it('rejects `role_assignments`, which Kibana supplies itself', () => {
      expect(
        issuesFor({ ...requestBody, role_assignments: { limit: { access: ['application'] } } })
      ).toEqual([
        expect.objectContaining({ code: 'unrecognized_keys', keys: ['role_assignments'] }),
      ]);
    });

    // Platform assumers come from server-side callers only, never from a browser.
    it('rejects `platformAssumers`, which only the server contract accepts', () => {
      expect(issuesFor({ ...requestBody, platformAssumers: ['relay'] })).toEqual([
        expect.objectContaining({ code: 'unrecognized_keys', keys: ['platformAssumers'] }),
      ]);
    });

    it('rejects organization_id, which Kibana derives from cloud context', () => {
      expect(issuesFor({ ...requestBody, organization_id: 'other-organization' })).toEqual([
        expect.objectContaining({ code: 'unrecognized_keys', keys: ['organization_id'] }),
      ]);
    });

    it('rejects an empty name', () => {
      expect(issuePathsFor({ ...requestBody, name: '' })).toContain('name');
    });

    it('rejects a name beyond the maximum length', () => {
      expect(
        issuePathsFor({
          ...requestBody,
          name: 'a'.repeat(SERVICE_ACCOUNT_NAME_MAX_LENGTH + 1),
        })
      ).toContain('name');
    });
  });
});
