/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';

import type { AuthenticatedUser, KibanaRequest } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { mockAuthenticatedUser } from '@kbn/core-security-common/mocks';
import { HTTPAuthorizationHeader } from '@kbn/core-security-server';
import type { MockedLogger } from '@kbn/logging-mocks';
import type {
  CheckPrivileges,
  CheckPrivilegesResponse,
  CheckPrivilegesWithRequest,
} from '@kbn/security-plugin-types-server';

import { ServiceAccountCredentialRefusedError } from './credential_refused_error';
import { SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS } from './fake_requests';
import { serviceAccountsMetrics } from './metrics';
import { ServiceAccountTokenExchangeError } from './token_exchange_error';
import {
  UIAM_SERVICE_ACCOUNT_MAX_ROLES,
  UIAM_SERVICE_ACCOUNT_ROLE_NAME_MAX_LENGTH,
} from './uiam_role_limits';
import { UiamServiceAccounts } from './uiam_service_accounts';
import type { SecurityLicense } from '../../common';
import { licenseMock } from '../../common/licensing/index.mock';
import {
  SERVICE_ACCOUNT_LIST_MAX_PAGE_SIZE,
  SERVICE_ACCOUNT_TOKEN_MAX_LENGTH,
} from '../../common/service_accounts';
import { auditLoggerMock, auditServiceMock } from '../audit/mocks';
import type { UiamServiceAccount, UiamServicePublic } from '../uiam';
import { uiamServiceMock } from '../uiam/uiam_service.mock';

describe('UiamServiceAccounts', () => {
  let serviceAccounts: UiamServiceAccounts;
  let mockLicense: jest.Mocked<SecurityLicense>;
  let mockUiam: jest.Mocked<UiamServicePublic>;
  let mockCheckPrivileges: jest.Mocked<CheckPrivileges>;
  let mockCheckPrivilegesWithRequest: jest.Mocked<CheckPrivilegesWithRequest>;
  let logger: MockedLogger;
  let getCurrentUser: jest.Mock<AuthenticatedUser | null, [KibanaRequest]>;
  let audit: ReturnType<typeof auditServiceMock.create>;
  let auditLogger: ReturnType<typeof auditLoggerMock.create>;

  const clusterPrivilegesResponse = (authorized: boolean): CheckPrivilegesResponse => ({
    hasAllRequested: authorized,
    username: 'elastic',
    privileges: {
      kibana: [],
      elasticsearch: { cluster: [{ privilege: 'manage_security', authorized }], index: {} },
    },
  });

  const createParams = { name: 'nightshift-relay', roles: ['viewer', 'editor'] };

  const createdAccount = {
    id: 'service-account-id',
    name: 'nightshift-relay',
    roles: ['viewer', 'editor'],
  };

  /** The role assignments Kibana sends for `createParams`: application-only, this project only, downscoped. */
  const expectedRoleAssignment = {
    role_id: 'security-application-only',
    organization_id: 'organization-id',
    all: false,
    project_ids: ['project-id'],
    application_roles: ['viewer', 'editor'],
  };
  const expectedRoleAssignments = { project: { security: [expectedRoleAssignment] } };

  const createMockRequest = (authHeader?: string): KibanaRequest =>
    httpServerMock.createKibanaRequest({
      headers: authHeader ? { authorization: authHeader } : {},
    });

  const validResponse: UiamServiceAccount = {
    id: 'service-account-id',
    type: 'organization' as const,
    scope: 'project' as const,
    name: 'nightshift-relay',
    organization_id: 'organization-id',
    project_type: 'security',
    project_id: 'project-id',
    role_assignments: expectedRoleAssignments,
    assumable_by: [
      {
        type: 'project-service-account' as const,
        organization_id: 'organization-id',
        project_type: 'security',
        project_id: 'project-id',
      },
    ],
  };

  /** A UIAM refusal as `UiamService` surfaces it: a Boom carrying UIAM's error payload. */
  const uiamRefusal = (code: string, statusCode = 400) => {
    const error = new Boom.Boom('[code/type] upstream wording', { statusCode });
    Object.assign(error.output.payload, { error: { code, message: 'upstream wording' } });
    return error;
  };

  beforeEach(() => {
    mockLicense = licenseMock.create();
    mockLicense.isEnabled.mockReturnValue(true);
    logger = loggingSystemMock.create().get('service-accounts') as MockedLogger;
    mockUiam = uiamServiceMock.create();
    getCurrentUser = jest.fn().mockReturnValue(null);
    mockCheckPrivileges = {
      atSpace: jest.fn(),
      atSpaces: jest.fn(),
      globally: jest.fn().mockResolvedValue(clusterPrivilegesResponse(true)),
    };
    mockCheckPrivilegesWithRequest = jest.fn().mockReturnValue(mockCheckPrivileges);
    auditLogger = auditLoggerMock.create();
    audit = auditServiceMock.create();
    audit.asScoped.mockReturnValue(auditLogger);

    serviceAccounts = new UiamServiceAccounts({
      logger,
      requestLifetimeMs: 600_000,
      license: mockLicense,
      uiam: mockUiam,
      checkPrivilegesWithRequest: mockCheckPrivilegesWithRequest,
      audit,
      getCurrentUser,
      cloudProjectContext: {
        organizationId: 'organization-id',
        projectId: 'project-id',
        projectType: 'security',
      },
    });
  });

  describe('#create', () => {
    it('forwards the caller access token, the project, the requested roles as application-only `role_assignments` and the derived `assumable_by`', async () => {
      mockUiam.createServiceAccount.mockResolvedValue(validResponse);

      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), createParams)
      ).resolves.toEqual(createdAccount);

      expect(mockUiam.createServiceAccount).toHaveBeenCalledTimes(1);
      expect(mockUiam.createServiceAccount).toHaveBeenCalledWith(
        new HTTPAuthorizationHeader('Bearer', 'essu_my_token'),
        {
          organization_id: 'organization-id',
          name: 'nightshift-relay',
          project_type: 'security',
          project_id: 'project-id',
          role_assignments: expectedRoleAssignments,
          assumable_by: [
            {
              type: 'project-service-account',
              organization_id: 'organization-id',
              project_type: 'security',
              project_id: 'project-id',
            },
          ],
        },
        undefined
      );
    });

    it('appends the named platform assumers to `assumable_by` after the project', async () => {
      mockUiam.createServiceAccount.mockResolvedValue(validResponse);

      await serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
        ...createParams,
        platformAssumers: ['relay', 'sandbox', 'relay'],
      });

      expect(mockUiam.createServiceAccount).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          assumable_by: [
            {
              type: 'project-service-account',
              organization_id: 'organization-id',
              project_type: 'security',
              project_id: 'project-id',
            },
            { type: 'platform-service-account', service_account_id: 'relay-service' },
            { type: 'platform-service-account', service_account_id: 'sandbox-api' },
          ],
        }),
        undefined
      );
    });

    it('refuses an assumer that is not in the catalog, without calling UIAM', async () => {
      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
          ...createParams,
          platformAssumers: ['unknown-service'],
        } as never)
      ).rejects.toMatchObject({ output: { statusCode: 400 } });

      expect(mockUiam.createServiceAccount).not.toHaveBeenCalled();
    });

    it('ignores an `assumable_by` passed in the params', async () => {
      mockUiam.createServiceAccount.mockResolvedValue(validResponse);

      await serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
        ...createParams,
        assumable_by: [{ type: 'platform-service-account', service_account_id: 'other-service' }],
      } as never);

      const [, body] = mockUiam.createServiceAccount.mock.calls[0];
      expect(JSON.stringify(body)).not.toContain('other-service');
    });

    // UIAM counts duplicates against its 50-role cap before dropping them, so the request is
    // normalized before it leaves.
    it('drops duplicate roles, keeping first occurrences in order', async () => {
      mockUiam.createServiceAccount.mockResolvedValue(validResponse);

      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
          ...createParams,
          roles: ['viewer', 'editor', 'viewer'],
        })
      ).resolves.toEqual(createdAccount);

      expect(mockUiam.createServiceAccount).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ role_assignments: expectedRoleAssignments }),
        undefined
      );
    });

    // UIAM role IDs are case-sensitive, so these are two different roles.
    it('keeps roles that differ only in case', async () => {
      mockUiam.createServiceAccount.mockResolvedValue(validResponse);
      const roles = ['Viewer', 'viewer'];

      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
          ...createParams,
          roles,
        })
      ).resolves.toEqual({ ...createdAccount, roles });

      expect(mockUiam.createServiceAccount).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          role_assignments: {
            project: { security: [{ ...expectedRoleAssignment, application_roles: roles }] },
          },
        }),
        undefined
      );
    });

    it("rejects an omitted `roles` with a 400 rather than granting the creator's privileges", async () => {
      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
          name: 'nightshift-relay',
        } as never)
      ).rejects.toMatchObject({
        output: { statusCode: 400 },
        message: expect.stringContaining('`roles`'),
      });

      expect(mockUiam.createServiceAccount).not.toHaveBeenCalled();
    });

    it.each([true, false])(
      'preserves API-key authentication when internal=%s',
      async (internal) => {
        getCurrentUser.mockReturnValue(
          mockAuthenticatedUser({
            authentication_type: 'api_key',
            api_key: { id: 'key-id', name: 'key-name', managed_by: 'cloud', internal },
          })
        );
        mockUiam.createServiceAccount.mockResolvedValue(validResponse);
        await expect(
          serviceAccounts.create(createMockRequest('ApiKey essu_key'), createParams)
        ).resolves.toEqual(createdAccount);
        expect(mockCheckPrivileges.globally).toHaveBeenCalledWith({
          elasticsearch: { cluster: ['manage_security'], index: {} },
        });
        expect(mockUiam.createServiceAccount).toHaveBeenCalledWith(
          new HTTPAuthorizationHeader('ApiKey', 'essu_key'),
          expect.objectContaining({ organization_id: 'organization-id' }),
          internal ? undefined : null
        );
      }
    );

    it('uses client authentication when API-key metadata is unavailable', async () => {
      mockUiam.createServiceAccount.mockResolvedValue(validResponse);
      await serviceAccounts.create(createMockRequest('ApiKey essu_key'), createParams);
      expect(mockUiam.createServiceAccount).toHaveBeenCalledWith(
        new HTTPAuthorizationHeader('ApiKey', 'essu_key'),
        expect.anything(),
        undefined
      );
    });

    it('rejects with a 403 when security features are disabled in Elasticsearch', async () => {
      mockLicense.isEnabled.mockReturnValue(false);

      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), createParams)
      ).rejects.toMatchObject({ output: { statusCode: 403 } });

      expect(mockUiam.createServiceAccount).not.toHaveBeenCalled();
    });

    it('rejects with a 401 when the request carries no authorization header', async () => {
      await expect(serviceAccounts.create(createMockRequest(), createParams)).rejects.toMatchObject(
        { output: { statusCode: 401 } }
      );

      expect(mockUiam.createServiceAccount).not.toHaveBeenCalled();
    });

    it.each(['ApiKey', 'apikey', 'APIKEY', 'aPiKeY'])(
      'rejects an Elasticsearch API key with scheme %s with a 400 before checking privileges',
      async (scheme) => {
        await expect(
          serviceAccounts.create(createMockRequest(`${scheme} a2V5LWlkOnNlY3JldA==`), createParams)
        ).rejects.toMatchObject({
          output: {
            statusCode: 400,
            payload: { message: 'Provided credential is not compatible with UIAM' },
          },
        });

        expect(mockCheckPrivilegesWithRequest).not.toHaveBeenCalled();
        expect(mockCheckPrivileges.globally).not.toHaveBeenCalled();
        expect(mockUiam.createServiceAccount).not.toHaveBeenCalled();
      }
    );

    it.each(['Bearer other_token', 'Basic dXNlcjpwYXNzd29yZA=='])(
      'preserves the 400 error for incompatible credentials: %s',
      async (authorization) => {
        await expect(
          serviceAccounts.create(createMockRequest(authorization), createParams)
        ).rejects.toMatchObject({
          output: {
            statusCode: 400,
            payload: { message: 'Provided credential is not compatible with UIAM' },
          },
        });

        expect(mockUiam.createServiceAccount).not.toHaveBeenCalled();
      }
    );

    it('checks the `manage_security` cluster privilege for the caller', async () => {
      mockUiam.createServiceAccount.mockResolvedValue(validResponse);
      const request = createMockRequest('Bearer essu_my_token');

      await serviceAccounts.create(request, createParams);

      expect(mockCheckPrivilegesWithRequest).toHaveBeenCalledWith(request);
      expect(mockCheckPrivileges.globally).toHaveBeenCalledWith({
        elasticsearch: { cluster: ['manage_security'], index: {} },
      });
    });

    it.each(['Bearer essu_my_token', 'ApiKey essu_key'])(
      'rejects %s when the caller lacks the `manage_security` cluster privilege',
      async (authorization) => {
        mockCheckPrivileges.globally.mockResolvedValue(clusterPrivilegesResponse(false));

        await expect(
          serviceAccounts.create(createMockRequest(authorization), createParams)
        ).rejects.toMatchObject({
          output: {
            statusCode: 403,
            payload: {
              message:
                'Cannot create a service account: missing `manage_security` cluster privilege',
            },
          },
        });

        expect(mockUiam.createServiceAccount).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledWith(
          'Refused to create a service account: missing `manage_security` cluster privilege'
        );
      }
    );

    // The response is taken as typed. By the time it arrives the account exists, so refusing to
    // report it would describe a failure that did not happen, to the caller and in the audit log.
    it.each<{ name: string; result: UiamServiceAccount }>([
      {
        name: 'an unsupported `assumable_by` principal',
        result: {
          ...validResponse,
          assumable_by: [{ type: 'unsupported-service-account', service_account_id: 'relay' }],
        } as never,
      },
      {
        name: 'a `role_assignments` shape UIAM has changed',
        result: { ...validResponse, role_assignments: 'everything' } as never,
      },
      {
        name: 'a missing `organization_id`',
        result: { ...validResponse, organization_id: undefined } as never,
      },
      {
        name: 'undeclared extra fields',
        result: { ...validResponse, revoked: false, creator: { type: 'user', id: '1' } } as never,
      },
    ])('reports the created account despite $name', async ({ result }) => {
      mockUiam.createServiceAccount.mockResolvedValue(result);

      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), createParams)
      ).resolves.toEqual(createdAccount);
      expect(logger.error).not.toHaveBeenCalled();
    });

    it(`accepts ${UIAM_SERVICE_ACCOUNT_MAX_ROLES} distinct roles, UIAM's cap`, async () => {
      mockUiam.createServiceAccount.mockResolvedValue(validResponse);
      const roles = Array.from({ length: UIAM_SERVICE_ACCOUNT_MAX_ROLES }, (_, i) => `role-${i}`);

      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
          ...createParams,
          roles,
        })
      ).resolves.toEqual({ ...createdAccount, roles });

      expect(mockUiam.createServiceAccount).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          role_assignments: {
            project: { security: [expect.objectContaining({ application_roles: roles })] },
          },
        }),
        undefined
      );
    });

    // UIAM encodes the roles into every token it mints, so it caps them far below Elasticsearch.
    it(`rejects more than ${UIAM_SERVICE_ACCOUNT_MAX_ROLES} distinct roles with a 400 before calling UIAM`, async () => {
      const roles = Array.from(
        { length: UIAM_SERVICE_ACCOUNT_MAX_ROLES + 1 },
        (_, i) => `role-${i}`
      );

      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
          ...createParams,
          roles,
        })
      ).rejects.toMatchObject({
        output: { statusCode: 400 },
        message: expect.stringContaining('`roles`'),
      });

      expect(mockUiam.createServiceAccount).not.toHaveBeenCalled();
    });

    it(`rejects a role name longer than ${UIAM_SERVICE_ACCOUNT_ROLE_NAME_MAX_LENGTH} characters with a 400 before calling UIAM`, async () => {
      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
          ...createParams,
          roles: ['a'.repeat(UIAM_SERVICE_ACCOUNT_ROLE_NAME_MAX_LENGTH + 1)],
        })
      ).rejects.toMatchObject({
        output: { statusCode: 400 },
        message: expect.stringContaining('`roles.0`'),
      });

      expect(mockUiam.createServiceAccount).not.toHaveBeenCalled();
    });

    it('rejects an empty `roles` with a 400 rather than asking UIAM for "no roles"', async () => {
      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
          ...createParams,
          roles: [],
        })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });

      expect(mockUiam.createServiceAccount).not.toHaveBeenCalled();
    });

    it('logs and rethrows upstream failures', async () => {
      mockUiam.createServiceAccount.mockRejectedValue(new Error('upstream exploded'));

      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), createParams)
      ).rejects.toThrow('upstream exploded');
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to create service account [nightshift-relay]')
      );
    });

    // UIAM's own wording is written for its clients. The first code only fires when the creator
    // has no application roles at all, so the message must not blame the roles that were asked for.
    it.each([
      ['0x138916', 'your credential grants no application roles'],
      ['0x91249F', 'downscoped twice'],
      ['0x97E147', 'a service account cannot create service accounts'],
    ])('rewords UIAM refusal %s as an actionable 400', async (code, wording) => {
      mockUiam.createServiceAccount.mockRejectedValue(uiamRefusal(code));

      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), createParams)
      ).rejects.toMatchObject({
        output: { statusCode: 400 },
        message: expect.stringContaining(wording),
      });
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to create service account [nightshift-relay]')
      );
    });

    // A duplicate name is already a 409 from UIAM, the same answer the Elasticsearch backend gives,
    // so there is nothing to reword.
    it('leaves other UIAM refusals as they are', async () => {
      const error = uiamRefusal('0xF448ED', 409); // CREATE_SA_NAME_ALREADY_EXISTS
      mockUiam.createServiceAccount.mockRejectedValue(error);

      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), createParams)
      ).rejects.toBe(error);
    });

    it('sends the trimmed description and reports the one UIAM stored', async () => {
      mockUiam.createServiceAccount.mockResolvedValue({
        ...validResponse,
        description: 'Relays the nightshift alerts.',
      });

      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
          ...createParams,
          description: ' Relays the nightshift alerts. ',
        })
      ).resolves.toEqual({ ...createdAccount, description: 'Relays the nightshift alerts.' });

      expect(mockUiam.createServiceAccount).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ description: 'Relays the nightshift alerts.' }),
        undefined
      );
    });

    it('reports no description when UIAM stored none', async () => {
      mockUiam.createServiceAccount.mockResolvedValue(validResponse);

      const created = await serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
        ...createParams,
        description: 'Relays the nightshift alerts.',
      });

      expect(created).not.toHaveProperty('description');
    });

    // UIAM refuses an empty string, so a blank description never reaches it.
    it('leaves a blank description out of the request', async () => {
      mockUiam.createServiceAccount.mockResolvedValue(validResponse);

      const created = await serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
        ...createParams,
        description: '   ',
      });

      expect(created).not.toHaveProperty('description');
      expect(mockUiam.createServiceAccount.mock.calls[0][1]).not.toHaveProperty('description');
    });

    it('sends the trimmed initials and the color as metadata and reports the ones UIAM stored', async () => {
      mockUiam.createServiceAccount.mockResolvedValue({
        ...validResponse,
        metadata: { initials: 'NR', color: '#1a2b3c' },
      });

      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
          ...createParams,
          initials: ' NR ',
          color: '#1a2b3c',
        })
      ).resolves.toEqual({ ...createdAccount, initials: 'NR', color: '#1a2b3c' });

      expect(mockUiam.createServiceAccount).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ metadata: { initials: 'NR', color: '#1a2b3c' } }),
        undefined
      );
    });

    it.each([
      ['initials', { initials: '🙂' }],
      ['a color', { color: '#abc' }],
    ])('sends %s alone as metadata', async (_, avatar) => {
      mockUiam.createServiceAccount.mockResolvedValue({ ...validResponse, metadata: avatar });

      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
          ...createParams,
          ...avatar,
        })
      ).resolves.toEqual({ ...createdAccount, ...avatar });

      expect(mockUiam.createServiceAccount.mock.calls[0][1].metadata).toStrictEqual(avatar);
    });

    // An empty `metadata` object adds nothing, so Kibana leaves it out.
    it.each([
      ['neither is given', {}],
      ['the initials are blank', { initials: '   ' }],
    ])('sends no metadata when %s', async (_, avatar) => {
      mockUiam.createServiceAccount.mockResolvedValue(validResponse);

      const created = await serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
        ...createParams,
        ...avatar,
      });

      expect(created).not.toHaveProperty('initials');
      expect(created).not.toHaveProperty('color');
      expect(mockUiam.createServiceAccount.mock.calls[0][1]).not.toHaveProperty('metadata');
    });

    it('reports no initials or color when UIAM stored none', async () => {
      mockUiam.createServiceAccount.mockResolvedValue(validResponse);

      const created = await serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
        ...createParams,
        initials: 'NR',
        color: '#1a2b3c',
      });

      expect(created).not.toHaveProperty('initials');
      expect(created).not.toHaveProperty('color');
    });

    it.each([
      ['initials of more than two characters', { initials: 'NRX' }],
      ['a color that is not a hex color', { color: 'red' }],
    ])('rejects %s before calling UIAM', async (_, avatar) => {
      await expect(
        serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
          ...createParams,
          ...avatar,
        })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(mockUiam.createServiceAccount).not.toHaveBeenCalled();
    });

    describe('audit', () => {
      const createEvent = (outcome: 'success' | 'failure') =>
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'service_account_create',
            category: ['iam'],
            type: ['user', 'creation'],
            outcome,
          }),
        });

      it('logs a `success` event naming the account UIAM created, scoped to the request', async () => {
        mockUiam.createServiceAccount.mockResolvedValue(validResponse);
        const request = createMockRequest('Bearer essu_my_token');

        await serviceAccounts.create(request, createParams);

        expect(audit.asScoped).toHaveBeenCalledWith(request);
        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(createEvent('success'));
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            user: { target: { id: 'service-account-id', name: 'nightshift-relay' } },
          })
        );
      });

      it('names the platform assumers in the `success` event, without returning them', async () => {
        mockUiam.createServiceAccount.mockResolvedValue(validResponse);

        const created = await serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
          ...createParams,
          platformAssumers: ['relay', 'relay'],
        });

        expect(created).not.toHaveProperty('platformAssumers');
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            message:
              'User has created service account [id=service-account-id, name=nightshift-relay] [platformAssumers=relay]',
          })
        );
      });

      it('logs a `success` event without `user.target.id` when UIAM omits the id', async () => {
        mockUiam.createServiceAccount.mockResolvedValue({
          ...validResponse,
          id: undefined,
        } as never);

        await serviceAccounts.create(createMockRequest('Bearer essu_my_token'), createParams);

        expect(auditLogger.log).toHaveBeenCalledWith(createEvent('success'));
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({ user: { target: { name: 'nightshift-relay' } } })
        );
      });

      it('logs a `failure` event with the name when the caller is not authorized', async () => {
        mockCheckPrivileges.globally.mockResolvedValue(clusterPrivilegesResponse(false));

        await expect(
          serviceAccounts.create(createMockRequest('Bearer essu_my_token'), createParams)
        ).rejects.toThrow();

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(createEvent('failure'));
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            user: { target: { name: 'nightshift-relay' } },
            error: {
              code: 'Error',
              message:
                'Cannot create a service account: missing `manage_security` cluster privilege',
            },
          })
        );
      });

      it('logs nothing when the request carries no authorization header', async () => {
        await expect(serviceAccounts.create(createMockRequest(), createParams)).rejects.toThrow();

        expect(auditLogger.log).not.toHaveBeenCalled();
      });

      it('logs nothing when security features are disabled', async () => {
        mockLicense.isEnabled.mockReturnValue(false);

        await expect(
          serviceAccounts.create(createMockRequest('Bearer essu_my_token'), createParams)
        ).rejects.toThrow();

        expect(auditLogger.log).not.toHaveBeenCalled();
      });

      it('logs nothing when UIAM refuses the create', async () => {
        mockUiam.createServiceAccount.mockRejectedValue(uiamRefusal('0xF448ED', 409));

        await expect(
          serviceAccounts.create(createMockRequest('Bearer essu_my_token'), createParams)
        ).rejects.toMatchObject({ output: { statusCode: 409 } });

        expect(auditLogger.log).not.toHaveBeenCalled();
      });

      it('logs nothing when the name did not validate', async () => {
        await expect(
          serviceAccounts.create(createMockRequest('Bearer essu_my_token'), {
            ...createParams,
            name: 'not valid!',
          })
        ).rejects.toMatchObject({ output: { statusCode: 400 } });

        expect(auditLogger.log).not.toHaveBeenCalled();
        expect(mockUiam.createServiceAccount).not.toHaveBeenCalled();
      });
    });
  });

  describe('#list', () => {
    const listedAccount = {
      ...validResponse,
      revoked: false,
      creator: {
        type: 'user' as const,
        id: 'user-id',
        first_name: 'Ada',
        last_name: 'Lovelace',
      },
    };
    const expectedEntry = {
      id: validResponse.id,
      name: validResponse.name,
      roles: ['viewer', 'editor'],
      enabled: true,
      assumable: true,
      createdBy: { type: 'user' as const, username: 'user-id', displayName: 'Ada Lovelace' },
    };

    it('calls UIAM as Kibana, not as the user, and maps the page onto directory entries', async () => {
      mockUiam.listServiceAccounts.mockResolvedValue({ service_accounts: [listedAccount] });

      const result = await serviceAccounts.list(createMockRequest('Bearer essu_my_token'));

      expect(result).toEqual({ serviceAccounts: [expectedEntry] });
      expect(result).not.toHaveProperty('nextPage');
      expect(mockUiam.listServiceAccounts).toHaveBeenCalledTimes(1);
      // The page size is defaulted here as well as at the route, so a programmatic caller and an
      // HTTP one ask UIAM for the same page.
      expect(mockUiam.listServiceAccounts).toHaveBeenCalledWith({
        limit: SERVICE_ACCOUNT_LIST_MAX_PAGE_SIZE,
      });
    });

    it('forwards limit and after, and passes through the nextPage cursor', async () => {
      mockUiam.listServiceAccounts.mockResolvedValue({
        service_accounts: [listedAccount],
        next_page: 'next',
      });
      const params = { limit: 25, after: 'cursor' };

      await expect(
        serviceAccounts.list(createMockRequest('Bearer essu_my_token'), params)
      ).resolves.toEqual({ serviceAccounts: [expectedEntry], nextPage: 'next' });

      expect(mockUiam.listServiceAccounts).toHaveBeenCalledWith(params);
    });

    // The same roles the account was created with, so the directory and the create response agree.
    it('reports the application roles UIAM holds for the account on this project', async () => {
      mockUiam.listServiceAccounts.mockResolvedValue({
        service_accounts: [
          {
            ...listedAccount,
            role_assignments: {
              // An earlier Kibana version granted these roles org-wide.
              organization: [
                {
                  role_id: 'organization-application-only',
                  organization_id: 'organization-id',
                  application_roles: ['viewer', 'editor'],
                },
              ],
              project: {
                security: [
                  {
                    role_id: 'security-custom',
                    organization_id: 'organization-id',
                    all: false,
                    project_ids: ['project-id'],
                    application_roles: ['analyst'],
                  },
                ],
              },
            },
          },
        ],
      });

      const result = await serviceAccounts.list(createMockRequest('Bearer essu_my_token'));

      expect(result.serviceAccounts[0].roles).toEqual(['viewer', 'editor', 'analyst']);
    });

    it('omits the display name when UIAM reports the creator without a name', async () => {
      mockUiam.listServiceAccounts.mockResolvedValue({
        service_accounts: [
          { ...validResponse, revoked: false, creator: { type: 'user' as const, id: 'user-id' } },
        ],
      });

      const result = await serviceAccounts.list(createMockRequest('Bearer essu_my_token'));

      expect(result.serviceAccounts[0].createdBy).toEqual({ type: 'user', username: 'user-id' });
    });

    it('maps an api-key creator onto an api_key binder', async () => {
      mockUiam.listServiceAccounts.mockResolvedValue({
        service_accounts: [
          {
            ...validResponse,
            revoked: false,
            creator: { type: 'api-key' as const, id: 'api-key-id', description: 'nightshift key' },
          },
        ],
      });

      const result = await serviceAccounts.list(createMockRequest('Bearer essu_my_token'));

      expect(result.serviceAccounts[0].createdBy).toEqual({
        type: 'api_key',
        apiKeyId: 'api-key-id',
        variant: 'uiam',
        apiKeyName: 'nightshift key',
      });
    });

    it('rejects with a 403 when security features are disabled in Elasticsearch', async () => {
      mockLicense.isEnabled.mockReturnValue(false);

      await expect(
        serviceAccounts.list(createMockRequest('Bearer essu_my_token'))
      ).rejects.toMatchObject({ output: { statusCode: 403 } });

      expect(mockUiam.listServiceAccounts).not.toHaveBeenCalled();
    });

    it('checks the `manage_security` cluster privilege for the caller', async () => {
      mockUiam.listServiceAccounts.mockResolvedValue({ service_accounts: [] });
      const request = createMockRequest('Bearer essu_my_token');

      await serviceAccounts.list(request);

      expect(mockCheckPrivilegesWithRequest).toHaveBeenCalledWith(request);
      expect(mockCheckPrivileges.globally).toHaveBeenCalledWith({
        elasticsearch: { cluster: ['manage_security'], index: {} },
      });
    });

    it('rejects with a 403 when the caller lacks the `manage_security` cluster privilege', async () => {
      mockCheckPrivileges.globally.mockResolvedValue(clusterPrivilegesResponse(false));

      await expect(
        serviceAccounts.list(createMockRequest('Bearer essu_my_token'))
      ).rejects.toMatchObject({ output: { statusCode: 403 } });

      expect(mockUiam.listServiceAccounts).not.toHaveBeenCalled();
    });

    it("propagates a 403 when UIAM refuses Kibana's assumable_by", async () => {
      mockUiam.listServiceAccounts.mockRejectedValue(Boom.forbidden('not assumable'));

      await expect(
        serviceAccounts.list(createMockRequest('Bearer essu_my_token'))
      ).rejects.toMatchObject({ output: { statusCode: 403 } });
    });

    it('propagates a 501 when UIAM has no collection GET', async () => {
      mockUiam.listServiceAccounts.mockRejectedValue(
        Boom.notImplemented('listing is not implemented')
      );

      await expect(
        serviceAccounts.list(createMockRequest('Bearer essu_my_token'))
      ).rejects.toMatchObject({ output: { statusCode: 501 } });
    });

    it('reports the description UIAM holds for the account', async () => {
      mockUiam.listServiceAccounts.mockResolvedValue({
        service_accounts: [{ ...listedAccount, description: 'Relays the nightshift alerts.' }],
      });

      const result = await serviceAccounts.list(createMockRequest('Bearer essu_my_token'));

      expect(result.serviceAccounts).toEqual([
        { ...expectedEntry, description: 'Relays the nightshift alerts.' },
      ]);
    });

    it.each([undefined, ''])('omits the description when UIAM reports %j', async (description) => {
      mockUiam.listServiceAccounts.mockResolvedValue({
        service_accounts: [{ ...listedAccount, description }],
      });

      const result = await serviceAccounts.list(createMockRequest('Bearer essu_my_token'));

      expect(result.serviceAccounts[0]).not.toHaveProperty('description');
    });

    it('reports the initials and color UIAM holds in the account metadata', async () => {
      mockUiam.listServiceAccounts.mockResolvedValue({
        service_accounts: [
          { ...listedAccount, metadata: { initials: 'NR', color: '#1a2b3c' } },
          { ...listedAccount, id: 'b', metadata: { initials: '🙂' } },
          { ...listedAccount, id: 'c', metadata: { color: '#abc' } },
        ],
      });

      const { serviceAccounts: entries } = await serviceAccounts.list(
        createMockRequest('Bearer essu_my_token')
      );

      expect(entries[0]).toEqual({ ...expectedEntry, initials: 'NR', color: '#1a2b3c' });
      expect(entries[1]).toMatchObject({ initials: '🙂' });
      expect(entries[1]).not.toHaveProperty('color');
      expect(entries[2]).toMatchObject({ color: '#abc' });
      expect(entries[2]).not.toHaveProperty('initials');
    });

    it.each([
      ['no metadata', undefined],
      ['empty metadata', {}],
      ['empty strings', { initials: '', color: '' }],
      ['values that are not strings', { initials: 42, color: ['#abc'] }],
    ])('omits the initials and color when UIAM reports %s', async (_, metadata) => {
      mockUiam.listServiceAccounts.mockResolvedValue({
        service_accounts: [{ ...listedAccount, metadata } as typeof listedAccount],
      });

      const result = await serviceAccounts.list(createMockRequest('Bearer essu_my_token'));

      expect(result.serviceAccounts[0]).not.toHaveProperty('initials');
      expect(result.serviceAccounts[0]).not.toHaveProperty('color');
    });
  });

  describe('#lookupAccountAsInternalUser', () => {
    const signal = new AbortController().signal;
    const account = {
      ...validResponse,
      revoked: false,
      creator: { type: 'user' as const, id: 'user-id' },
    };

    it('looks the account up as Kibana and passes the signal on', async () => {
      mockUiam.getServiceAccount.mockResolvedValue(account);

      await expect(
        serviceAccounts.lookupAccountAsInternalUser('service-account-id', { signal })
      ).resolves.toEqual({ status: 'present' });
      expect(mockUiam.getServiceAccount).toHaveBeenCalledWith('service-account-id', { signal });
    });

    it('reports a revoked account as missing', async () => {
      mockUiam.getServiceAccount.mockResolvedValue({ ...account, revoked: true });

      await expect(
        serviceAccounts.lookupAccountAsInternalUser('service-account-id', { signal })
      ).resolves.toEqual({ status: 'missing' });
    });

    it('reports an account UIAM does not know as missing', async () => {
      mockUiam.getServiceAccount.mockResolvedValue(null);

      await expect(
        serviceAccounts.lookupAccountAsInternalUser('service-account-id', { signal })
      ).resolves.toEqual({ status: 'missing' });
    });

    it.each([
      ['an account Kibana may not assume', uiamRefusal('0x93B121', 403)],
      ['an outage', new Error('connect ECONNREFUSED')],
    ])('reports unknown for %s', async (_, error) => {
      mockUiam.getServiceAccount.mockRejectedValue(error);

      await expect(
        serviceAccounts.lookupAccountAsInternalUser('service-account-id', { signal })
      ).resolves.toEqual({ status: 'unknown' });
    });

    it('reports unknown when security features are disabled', async () => {
      mockLicense.isEnabled.mockReturnValue(false);

      await expect(
        serviceAccounts.lookupAccountAsInternalUser('service-account-id', { signal })
      ).resolves.toEqual({ status: 'unknown' });
      expect(mockUiam.getServiceAccount).not.toHaveBeenCalled();
    });
  });

  describe('#get', () => {
    const retrievedAccount = {
      ...validResponse,
      revoked: false,
      creator: {
        type: 'user' as const,
        id: 'user-id',
        first_name: 'Ada',
        last_name: 'Lovelace',
      },
    };

    it('calls UIAM as Kibana, not as the user, and maps the account onto a directory entry', async () => {
      mockUiam.getServiceAccount.mockResolvedValue(retrievedAccount);

      await expect(
        serviceAccounts.get(createMockRequest('Bearer essu_my_token'), 'service-account-id')
      ).resolves.toEqual({
        id: validResponse.id,
        name: validResponse.name,
        roles: ['viewer', 'editor'],
        enabled: true,
        assumable: true,
        createdBy: { type: 'user', username: 'user-id', displayName: 'Ada Lovelace' },
      });

      expect(mockUiam.getServiceAccount).toHaveBeenCalledTimes(1);
      expect(mockUiam.getServiceAccount).toHaveBeenCalledWith('service-account-id');
    });

    it('maps an api-key creator onto an api_key binder', async () => {
      const withApiKeyCreator = {
        ...validResponse,
        revoked: false,
        creator: {
          type: 'api-key' as const,
          id: 'api-key-id',
          description: 'nightshift key',
        },
      };
      mockUiam.getServiceAccount.mockResolvedValue(withApiKeyCreator);

      const result = await serviceAccounts.get(
        createMockRequest('Bearer essu_my_token'),
        'service-account-id'
      );

      expect(result.createdBy).toEqual({
        type: 'api_key',
        apiKeyId: 'api-key-id',
        variant: 'uiam',
        apiKeyName: 'nightshift key',
      });
    });

    it('rejects with a 403 when security features are disabled in Elasticsearch', async () => {
      mockLicense.isEnabled.mockReturnValue(false);

      await expect(
        serviceAccounts.get(createMockRequest('Bearer essu_my_token'), 'service-account-id')
      ).rejects.toMatchObject({ output: { statusCode: 403 } });

      expect(mockUiam.getServiceAccount).not.toHaveBeenCalled();
    });

    it('checks the `manage_security` cluster privilege for the caller', async () => {
      mockUiam.getServiceAccount.mockResolvedValue(retrievedAccount);
      const request = createMockRequest('Bearer essu_my_token');

      await serviceAccounts.get(request, 'service-account-id');

      expect(mockCheckPrivilegesWithRequest).toHaveBeenCalledWith(request);
      expect(mockCheckPrivileges.globally).toHaveBeenCalledWith({
        elasticsearch: { cluster: ['manage_security'], index: {} },
      });
    });

    it('rejects with a 403 when the caller lacks the `manage_security` cluster privilege', async () => {
      mockCheckPrivileges.globally.mockResolvedValue(clusterPrivilegesResponse(false));

      await expect(
        serviceAccounts.get(createMockRequest('Bearer essu_my_token'), 'service-account-id')
      ).rejects.toMatchObject({ output: { statusCode: 403 } });

      expect(mockUiam.getServiceAccount).not.toHaveBeenCalled();
    });

    it('answers 404 when UIAM has no such account', async () => {
      mockUiam.getServiceAccount.mockResolvedValue(null);

      await expect(
        serviceAccounts.get(createMockRequest('Bearer essu_my_token'), 'service-account-id')
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('reports the description UIAM holds for the account', async () => {
      mockUiam.getServiceAccount.mockResolvedValue({
        ...retrievedAccount,
        description: 'Relays the nightshift alerts.',
      });

      await expect(
        serviceAccounts.get(createMockRequest('Bearer essu_my_token'), 'service-account-id')
      ).resolves.toMatchObject({ description: 'Relays the nightshift alerts.' });
    });

    it('reports the initials and color UIAM holds in the account metadata', async () => {
      mockUiam.getServiceAccount.mockResolvedValue({
        ...retrievedAccount,
        metadata: { initials: 'NR', color: '#1a2b3c' },
      });

      await expect(
        serviceAccounts.get(createMockRequest('Bearer essu_my_token'), 'service-account-id')
      ).resolves.toMatchObject({ initials: 'NR', color: '#1a2b3c' });
    });

    it('omits the initials and color when UIAM reports no metadata', async () => {
      mockUiam.getServiceAccount.mockResolvedValue(retrievedAccount);

      const account = await serviceAccounts.get(
        createMockRequest('Bearer essu_my_token'),
        'service-account-id'
      );

      expect(account).not.toHaveProperty('initials');
      expect(account).not.toHaveProperty('color');
    });

    it('propagates any other UIAM refusal unchanged', async () => {
      const refusal = uiamRefusal('0x93B121', 403);
      mockUiam.getServiceAccount.mockRejectedValue(refusal);

      await expect(
        serviceAccounts.get(createMockRequest('Bearer essu_my_token'), 'service-account-id')
      ).rejects.toBe(refusal);
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('answers 404 for an account UIAM still holds but has revoked', async () => {
      mockUiam.getServiceAccount.mockResolvedValue({ ...retrievedAccount, revoked: true });

      await expect(
        serviceAccounts.get(createMockRequest('Bearer essu_my_token'), 'service-account-id')
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
    });
  });

  describe('#getSummary', () => {
    const retrievedAccount = {
      ...validResponse,
      revoked: false,
      description: 'Relays the nightshift alerts.',
      creator: { type: 'user' as const, id: 'user-id' },
    };

    it('reports only the name and status of the account UIAM returns', async () => {
      mockUiam.getServiceAccount.mockResolvedValue(retrievedAccount);

      await expect(serviceAccounts.getSummary('service-account-id')).resolves.toEqual({
        id: validResponse.id,
        name: validResponse.name,
        enabled: true,
        assumable: true,
      });
      expect(mockUiam.getServiceAccount).toHaveBeenCalledWith('service-account-id', {
        signal: undefined,
      });
    });

    it('authorizes no user', async () => {
      mockUiam.getServiceAccount.mockResolvedValue(retrievedAccount);

      await serviceAccounts.getSummary('service-account-id');

      expect(mockCheckPrivilegesWithRequest).not.toHaveBeenCalled();
    });

    it('resolves `null` when UIAM has no such account', async () => {
      mockUiam.getServiceAccount.mockResolvedValue(null);

      await expect(serviceAccounts.getSummary('service-account-id')).resolves.toBeNull();
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('resolves `null` for an account UIAM still holds but has revoked', async () => {
      mockUiam.getServiceAccount.mockResolvedValue({ ...retrievedAccount, revoked: true });

      await expect(serviceAccounts.getSummary('service-account-id')).resolves.toBeNull();
    });

    it('propagates any other UIAM refusal unchanged', async () => {
      const refusal = uiamRefusal('0x93B121', 403);
      mockUiam.getServiceAccount.mockRejectedValue(refusal);

      await expect(serviceAccounts.getSummary('service-account-id')).rejects.toBe(refusal);
    });

    it('rejects with a 403 when security features are disabled in Elasticsearch', async () => {
      mockLicense.isEnabled.mockReturnValue(false);

      await expect(serviceAccounts.getSummary('service-account-id')).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(mockUiam.getServiceAccount).not.toHaveBeenCalled();
    });
  });

  describe('#delete', () => {
    beforeEach(() => {
      getCurrentUser.mockReturnValue(mockAuthenticatedUser({ username: 'user-id' }));
    });

    it('rejects a credential UIAM would not accept, without revoking', async () => {
      await expect(
        serviceAccounts.delete(
          createMockRequest('Basic dXNlcjpwYXNzd29yZA=='),
          'service-account-id'
        )
      ).rejects.toMatchObject({ output: { statusCode: 400 } });

      expect(mockUiam.revokeServiceAccount).not.toHaveBeenCalled();
    });

    it('rejects a request without credentials, without revoking', async () => {
      await expect(
        serviceAccounts.delete(createMockRequest(), 'service-account-id')
      ).rejects.toMatchObject({ output: { statusCode: 401 } });

      expect(mockUiam.revokeServiceAccount).not.toHaveBeenCalled();
    });

    it('rejects a service account caller, without revoking', async () => {
      getCurrentUser.mockReturnValue(
        mockAuthenticatedUser({
          username: 'caller-service-account-id',
          authentication_provider: { type: 'http', name: '__http__' },
          authentication_realm: { type: '_cloud_service_account', name: '_cloud_service_account' },
        })
      );

      await expect(
        serviceAccounts.delete(createMockRequest('Bearer essu_my_token'), 'service-account-id')
      ).rejects.toMatchObject({
        output: {
          statusCode: 400,
          payload: {
            message:
              'Cannot delete a service account: a service account cannot delete service ' +
              'accounts. Make the request from a user session',
          },
        },
      });

      expect(mockUiam.revokeServiceAccount).not.toHaveBeenCalled();
    });

    it('revokes the account in UIAM as Kibana, not as the user', async () => {
      const request = createMockRequest('Bearer essu_my_token');

      await expect(serviceAccounts.delete(request, 'service-account-id')).resolves.toEqual({
        warnings: [],
      });

      expect(mockUiam.revokeServiceAccount).toHaveBeenCalledTimes(1);
      expect(mockUiam.revokeServiceAccount).toHaveBeenCalledWith('service-account-id');
      expect(mockCheckPrivilegesWithRequest).toHaveBeenCalledWith(request);
      expect(mockCheckPrivileges.globally).toHaveBeenCalledWith({
        elasticsearch: { cluster: ['manage_security'], index: {} },
      });
    });

    it('rejects with a 403 when security features are disabled in Elasticsearch', async () => {
      mockLicense.isEnabled.mockReturnValue(false);

      await expect(
        serviceAccounts.delete(createMockRequest('Bearer essu_my_token'), 'service-account-id')
      ).rejects.toMatchObject({ output: { statusCode: 403 } });

      expect(mockUiam.revokeServiceAccount).not.toHaveBeenCalled();
    });

    it('rejects with a 403 when the caller lacks the `manage_security` cluster privilege', async () => {
      mockCheckPrivileges.globally.mockResolvedValue(clusterPrivilegesResponse(false));

      await expect(
        serviceAccounts.delete(createMockRequest('Bearer essu_my_token'), 'service-account-id')
      ).rejects.toMatchObject({ output: { statusCode: 403 } });

      expect(mockUiam.revokeServiceAccount).not.toHaveBeenCalled();
    });

    it('answers 404 for the 403 UIAM sends for an account it does not know', async () => {
      mockUiam.revokeServiceAccount.mockRejectedValue(uiamRefusal('0xEDF789', 403));

      await expect(
        serviceAccounts.delete(createMockRequest('Bearer essu_my_token'), 'service-account-id')
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
    });

    it('propagates any other UIAM refusal unchanged', async () => {
      const refusal = uiamRefusal('0x93B121', 403);
      mockUiam.revokeServiceAccount.mockRejectedValue(refusal);

      await expect(
        serviceAccounts.delete(createMockRequest('Bearer essu_my_token'), 'service-account-id')
      ).rejects.toBe(refusal);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to delete service account')
      );
    });
  });

  describe('fake request lifecycle', () => {
    beforeEach(() => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      jest.setSystemTime(new Date('2026-08-20T12:00:00.000Z'));

      let counter = 0;
      mockUiam.exchangeServiceAccountToken.mockImplementation(async () => ({
        token: `essu_token_${++counter}`,
      }));
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    describe('#createFakeRequest', () => {
      it('mints a token and returns a service-account-bound fake request', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
          spaceId: 'marketing',
        });

        expect(mockUiam.exchangeServiceAccountToken).toHaveBeenCalledWith('service-account-id');
        expect(request.isFakeRequest).toBe(true);
        expect(request.headers.authorization).toBe('Bearer essu_token_1');
        expect(request.spaceId).toBe('marketing');
        expect(request.auth.isAuthenticated).toBe(true);
      });

      it('rejects with a 403 when security features are disabled in Elasticsearch', async () => {
        mockLicense.isEnabled.mockReturnValue(false);

        await expect(
          serviceAccounts.createFakeRequest({ serviceAccountId: 'service-account-id' })
        ).rejects.toMatchObject({ refusal: 'security_disabled', output: { statusCode: 403 } });

        expect(mockUiam.exchangeServiceAccountToken).not.toHaveBeenCalled();
      });

      // The exchange response is spec/live-verified but still validated so that a shape change
      // fails loudly rather than leaking a partially-undefined credential into a request.
      it('rejects when the exchange response does not match the expected shape', async () => {
        mockUiam.exchangeServiceAccountToken.mockResolvedValue({ credential: 'nope' } as never);

        await expect(
          serviceAccounts.createFakeRequest({ serviceAccountId: 'service-account-id' })
        ).rejects.toThrow('Error occurred during service account token exchange');
      });

      it('rejects when the exchange response contains an empty token', async () => {
        mockUiam.exchangeServiceAccountToken.mockResolvedValue({ token: '' });

        await expect(
          serviceAccounts.createFakeRequest({ serviceAccountId: 'service-account-id' })
        ).rejects.toThrow('Error occurred during service account token exchange');
      });

      // The token carries the account's roles, so an account that fills UIAM's role limits with
      // long, incompressible names mints a token near UIAM's own ceiling. UIAM signs a JWT of up
      // to 65,536 bytes, LZ4 can grow incompressible input by 273 bytes, and a 4-byte length and
      // an 8-byte checksum are added before it is base64-encoded and prefixed.
      it('accepts a token as long as the longest UIAM will mint', async () => {
        const token = `essu_${'a'.repeat(4 * Math.ceil((65_536 + 273 + 4 + 8) / 3))}`;
        mockUiam.exchangeServiceAccountToken.mockResolvedValue({ token });

        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });

        expect(request.headers.authorization).toBe(`Bearer ${token}`);
      });

      it(`rejects a token longer than ${SERVICE_ACCOUNT_TOKEN_MAX_LENGTH} characters`, async () => {
        mockUiam.exchangeServiceAccountToken.mockResolvedValue({
          token: 'a'.repeat(SERVICE_ACCOUNT_TOKEN_MAX_LENGTH + 1),
        });

        await expect(
          serviceAccounts.createFakeRequest({ serviceAccountId: 'service-account-id' })
        ).rejects.toThrow('Error occurred during service account token exchange');
      });

      it.each([408, 429, 500, 502, 503, 504])(
        'classifies HTTP %s as retryable and preserves its cause',
        async (statusCode) => {
          const cause = new Boom.Boom('temporary failure', { statusCode });
          mockUiam.exchangeServiceAccountToken.mockRejectedValue(cause);
          await expect(
            serviceAccounts.createFakeRequest({ serviceAccountId: 'service-account-id' })
          ).rejects.toMatchObject({ cause, retryable: true });
        }
      );

      it.each([400, 401, 403, 404, 409, 501])(
        'classifies HTTP %s as terminal',
        async (statusCode) => {
          const cause = new Boom.Boom('rejected', { statusCode });
          mockUiam.exchangeServiceAccountToken.mockRejectedValue(cause);
          await expect(
            serviceAccounts.createFakeRequest({ serviceAccountId: 'service-account-id' })
          ).rejects.toMatchObject({
            cause,
            retryable: false,
            statusCode,
            message: `Error occurred during service account token exchange (status ${statusCode}).`,
          });
        }
      );

      it.each(['0xEDF789', '0x3B8626', '0x93B121'])(
        'stops retrying terminal UIAM code %s even with a transient HTTP status',
        async (code) => {
          const cause = new Boom.Boom('rejected', { statusCode: 503 });
          Object.assign(cause.output.payload, { error: { code } });
          mockUiam.exchangeServiceAccountToken.mockRejectedValue(cause);
          await expect(
            serviceAccounts.createFakeRequest({ serviceAccountId: 'service-account-id' })
          ).rejects.toMatchObject({ cause, retryable: false });
        }
      );

      it('keeps the UIAM error code, so metrics can name the reason', async () => {
        const cause = new Boom.Boom('rejected', { statusCode: 403 });
        Object.assign(cause.output.payload, { error: { code: '0x3B8626' } });
        mockUiam.exchangeServiceAccountToken.mockRejectedValue(cause);

        await expect(
          serviceAccounts.createFakeRequest({ serviceAccountId: 'service-account-id' })
        ).rejects.toMatchObject({ statusCode: 403, errorCode: '0x3B8626' });
      });

      it('measures the exchange as the initial mint of a UIAM account', async () => {
        const measure = jest.spyOn(serviceAccountsMetrics, 'measureTokenExchange');

        await serviceAccounts.createFakeRequest({ serviceAccountId: 'service-account-id' });

        expect(measure).toHaveBeenCalledWith(
          { backend: 'uiam', trigger: 'initial' },
          expect.any(Function)
        );
        measure.mockRestore();
      });

      it.each([
        ['ECONNREFUSED', true],
        ['EAI_AGAIN', true],
        ['ENETUNREACH', true],
        ['EHOSTUNREACH', true],
        ['UND_ERR_CONNECT_TIMEOUT', true],
        ['ECONNRESET', false],
        ['ECONNABORTED', false],
        ['EPIPE', false],
        ['ETIMEDOUT', false],
        ['UND_ERR_HEADERS_TIMEOUT', false],
        ['UND_ERR_BODY_TIMEOUT', false],
        ['UND_ERR_SOCKET', false],
      ])('retries transport failure %s from fetch (not sent: %s)', async (code, notSent) => {
        const cause = new TypeError('fetch failed', {
          cause: Object.assign(new Error('transport failure'), { code }),
        });
        mockUiam.exchangeServiceAccountToken.mockRejectedValue(cause);
        await expect(
          serviceAccounts.createFakeRequest({ serviceAccountId: 'service-account-id' })
        ).rejects.toMatchObject({
          cause,
          retryable: true,
          notSent,
          statusCode: undefined,
          message: 'Error occurred during service account token exchange.',
        });
        expect(mockUiam.exchangeServiceAccountToken).toHaveBeenCalledTimes(notSent ? 2 : 1);
      });

      it('recovers from a connection failure with one immediate retry', async () => {
        mockUiam.exchangeServiceAccountToken.mockRejectedValueOnce(
          new TypeError('fetch failed', {
            cause: Object.assign(new Error('connect timeout'), { code: 'UND_ERR_CONNECT_TIMEOUT' }),
          })
        );

        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });

        expect(mockUiam.exchangeServiceAccountToken).toHaveBeenCalledTimes(2);
        expect(request.headers.authorization).toBe('Bearer essu_token_1');
      });

      it('leaves the retry to the caller when UIAM answers with an error', async () => {
        mockUiam.exchangeServiceAccountToken.mockRejectedValueOnce(Boom.serverUnavailable());

        await expect(
          serviceAccounts.createFakeRequest({ serviceAccountId: 'service-account-id' })
        ).rejects.toMatchObject({ retryable: true });
        expect(mockUiam.exchangeServiceAccountToken).toHaveBeenCalledTimes(1);
      });

      it.each(['ENOTFOUND', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNCLASSIFIED'])(
        'does not retry transport/configuration failure %s',
        async (code) => {
          const cause = Object.assign(new Error('failure'), { code });
          mockUiam.exchangeServiceAccountToken.mockRejectedValue(cause);
          await expect(
            serviceAccounts.createFakeRequest({ serviceAccountId: 'service-account-id' })
          ).rejects.toMatchObject({ cause, retryable: false });
        }
      );

      it.each([
        ['20', 20_000],
        ['Thu, 20 Aug 2026 12:00:30 GMT', 30_000],
        ['Thu, 20 Aug 2026 11:00:00 GMT', 0],
        ['', 0],
        ['invalid', 0],
        ['Infinity', 0],
        ['-1', 0],
        ['9'.repeat(400), 0],
      ])('interprets Retry-After %s as %s milliseconds', async (retryAfter, retryAfterMs) => {
        const cause = Boom.serverUnavailable('temporary failure');
        cause.output.headers['retry-after'] = retryAfter;
        mockUiam.exchangeServiceAccountToken.mockRejectedValue(cause);
        await expect(
          serviceAccounts.createFakeRequest({ serviceAccountId: 'service-account-id' })
        ).rejects.toMatchObject({ retryable: true, retryAfterMs });
      });

      it('logs the service account ID without the upstream credential-bearing error message', async () => {
        const cause = new Error('secret-credential');
        mockUiam.exchangeServiceAccountToken.mockRejectedValue(cause);
        await expect(
          serviceAccounts.createFakeRequest({ serviceAccountId: 'service-account-id' })
        ).rejects.toBeInstanceOf(ServiceAccountTokenExchangeError);
        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('service-account-id'));
        for (const call of jest.mocked(logger.error).mock.calls) {
          expect(String(call[0])).not.toContain('secret-credential');
        }
      });

      it('logs and rethrows exchange failures', async () => {
        mockUiam.exchangeServiceAccountToken.mockRejectedValue(new Error('upstream exploded'));

        await expect(
          serviceAccounts.createFakeRequest({ serviceAccountId: 'service-account-id' })
        ).rejects.toMatchObject({ cause: new Error('upstream exploded'), retryable: false });
      });
    });

    describe('#reauthenticateFakeRequest', () => {
      it('returns null for requests that are not bound to a service account', async () => {
        await expect(
          serviceAccounts.reauthenticateFakeRequest(httpServerMock.createFakeKibanaRequest({}))
        ).resolves.toBeNull();
        expect(mockUiam.exchangeServiceAccountToken).not.toHaveBeenCalled();
      });

      it('reuses the current token without minting when it was minted recently', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        mockUiam.exchangeServiceAccountToken.mockClear();

        await expect(serviceAccounts.reauthenticateFakeRequest(request)).resolves.toEqual({
          authorization: 'Bearer essu_token_1',
        });
        expect(mockUiam.exchangeServiceAccountToken).not.toHaveBeenCalled();
      });

      it('mints a replacement and updates the request once the reuse window has passed', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        mockUiam.exchangeServiceAccountToken.mockClear();

        jest.advanceTimersByTime(SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS);

        await expect(serviceAccounts.reauthenticateFakeRequest(request)).resolves.toEqual({
          authorization: 'Bearer essu_token_2',
        });
        expect(mockUiam.exchangeServiceAccountToken).toHaveBeenCalledTimes(1);
        expect(request.headers.authorization).toBe('Bearer essu_token_2');
      });

      it('returns null instead of throwing when minting fails', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        mockUiam.exchangeServiceAccountToken.mockClear();
        mockUiam.exchangeServiceAccountToken.mockRejectedValue(new Error('exchange failed'));

        jest.advanceTimersByTime(SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS);

        await expect(serviceAccounts.reauthenticateFakeRequest(request)).resolves.toBeNull();
        // The stale credential is left in place for the original 401 to propagate.
        expect(request.headers.authorization).toBe('Bearer essu_token_1');
      });

      it('permanently stops a rejected request while another request for the same account remains usable', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        const otherRequest = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        jest.advanceTimersByTime(SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS);
        mockUiam.exchangeServiceAccountToken.mockRejectedValueOnce(Boom.forbidden('revoked'));
        await expect(serviceAccounts.reauthenticateFakeRequest(request)).resolves.toBeNull();
        jest.advanceTimersByTime(6_000);
        await expect(serviceAccounts.reauthenticateFakeRequest(request)).resolves.toBeNull();
        expect(mockUiam.exchangeServiceAccountToken).toHaveBeenCalledTimes(3);
        expect(await serviceAccounts.reauthenticateFakeRequest(otherRequest)).toEqual({
          authorization: 'Bearer essu_token_3',
        });
      });

      it('recovers from a temporary outage after the backoff', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        jest.advanceTimersByTime(SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS);
        mockUiam.exchangeServiceAccountToken.mockRejectedValueOnce(Boom.serverUnavailable());
        await expect(serviceAccounts.reauthenticateFakeRequest(request)).resolves.toBeNull();
        jest.advanceTimersByTime(4_999);
        await expect(serviceAccounts.reauthenticateFakeRequest(request)).resolves.toBeNull();
        expect(mockUiam.exchangeServiceAccountToken).toHaveBeenCalledTimes(2);
        jest.advanceTimersByTime(1);
        await expect(serviceAccounts.reauthenticateFakeRequest(request)).resolves.toEqual({
          authorization: 'Bearer essu_token_2',
        });
      });

      it('returns null without minting once the request lease has expired', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        mockUiam.exchangeServiceAccountToken.mockClear();

        jest.advanceTimersByTime(600_000);

        await expect(serviceAccounts.reauthenticateFakeRequest(request)).resolves.toBeNull();
        expect(mockUiam.exchangeServiceAccountToken).not.toHaveBeenCalled();
        expect(request.headers.authorization).toBe('Bearer essu_token_1');
      });
    });

    describe('#refreshFakeRequestBeforeUse', () => {
      beforeEach(() => {
        let counter = 0;
        mockUiam.exchangeServiceAccountToken.mockImplementation(async () => ({
          token: `essu_token_${++counter}`,
          expires_in: 'PT5M',
        }));
      });

      it('returns null for requests that are not bound to a service account', async () => {
        await expect(
          serviceAccounts.refreshFakeRequestBeforeUse(
            httpServerMock.createFakeKibanaRequest({}),
            60_000
          )
        ).resolves.toBeNull();
        expect(mockUiam.exchangeServiceAccountToken).not.toHaveBeenCalled();
      });

      it('returns null without minting once the authorization header was swapped', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        (request.headers as Record<string, string>).authorization = 'Bearer someone_else';
        mockUiam.exchangeServiceAccountToken.mockClear();
        jest.advanceTimersByTime(5 * 60_000);

        await expect(
          serviceAccounts.refreshFakeRequestBeforeUse(request, 60_000)
        ).resolves.toBeNull();
        expect(mockUiam.exchangeServiceAccountToken).not.toHaveBeenCalled();
        expect(request.headers.authorization).toBe('Bearer someone_else');
      });

      it('keeps a token that covers the call', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        mockUiam.exchangeServiceAccountToken.mockClear();

        jest.advanceTimersByTime(4 * 60_000);

        await expect(serviceAccounts.refreshFakeRequestBeforeUse(request, 60_000)).resolves.toEqual(
          { authorization: 'Bearer essu_token_1' }
        );
        expect(mockUiam.exchangeServiceAccountToken).not.toHaveBeenCalled();
      });

      it('replaces a token UIAM says would expire within the call', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        mockUiam.exchangeServiceAccountToken.mockClear();

        jest.advanceTimersByTime(4 * 60_000 + 1);

        await expect(serviceAccounts.refreshFakeRequestBeforeUse(request, 60_000)).resolves.toEqual(
          { authorization: 'Bearer essu_token_2' }
        );
        expect(mockUiam.exchangeServiceAccountToken).toHaveBeenCalledTimes(1);
        expect(request.headers.authorization).toBe('Bearer essu_token_2');
      });

      it.each([undefined, null, 300, '300', 'not-a-duration', 'P'.padEnd(65, '1')])(
        'uses age-based refresh when UIAM reports the lifetime as %p',
        async (expiresIn) => {
          mockUiam.exchangeServiceAccountToken.mockResolvedValue({
            token: 'essu_token_unknown',
            expires_in: expiresIn as string,
          });
          const request = await serviceAccounts.createFakeRequest({
            serviceAccountId: 'service-account-id',
          });
          mockUiam.exchangeServiceAccountToken.mockClear();

          await expect(
            serviceAccounts.refreshFakeRequestBeforeUse(request, 60_000)
          ).resolves.toEqual({ authorization: 'Bearer essu_token_unknown' });
          expect(mockUiam.exchangeServiceAccountToken).not.toHaveBeenCalled();

          mockUiam.exchangeServiceAccountToken.mockResolvedValueOnce({
            token: 'essu_replacement',
            expires_in: 'PT5M',
          });
          jest.advanceTimersByTime(SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS + 1);

          await expect(
            serviceAccounts.refreshFakeRequestBeforeUse(request, 60_000)
          ).resolves.toEqual({ authorization: 'Bearer essu_replacement' });
          expect(mockUiam.exchangeServiceAccountToken).toHaveBeenCalledTimes(1);

          // A later valid expiry restores selective reuse instead of minting every ten seconds.
          jest.advanceTimersByTime(SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS + 1);
          await expect(
            serviceAccounts.refreshFakeRequestBeforeUse(request, 60_000)
          ).resolves.toEqual({ authorization: 'Bearer essu_replacement' });
          expect(mockUiam.exchangeServiceAccountToken).toHaveBeenCalledTimes(1);
        }
      );

      it('keeps an unknown-lifetime token after a transient refresh failure and backs off', async () => {
        mockUiam.exchangeServiceAccountToken.mockResolvedValueOnce({ token: 'essu_unknown' });
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        mockUiam.exchangeServiceAccountToken.mockClear();
        mockUiam.exchangeServiceAccountToken.mockRejectedValue(
          Boom.serverUnavailable('UIAM is down')
        );
        jest.advanceTimersByTime(SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS + 1);

        await expect(
          serviceAccounts.refreshFakeRequestBeforeUse(request, 60_000)
        ).resolves.toBeNull();
        await expect(
          serviceAccounts.refreshFakeRequestBeforeUse(request, 60_000)
        ).resolves.toBeNull();

        expect(request.headers.authorization).toBe('Bearer essu_unknown');
        expect(mockUiam.exchangeServiceAccountToken).toHaveBeenCalledTimes(1);
      });

      it('returns null when a replacement cannot be minted for now', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        mockUiam.exchangeServiceAccountToken.mockRejectedValue(
          Boom.serverUnavailable('UIAM is down')
        );

        jest.advanceTimersByTime(4 * 60_000 + 1);

        await expect(
          serviceAccounts.refreshFakeRequestBeforeUse(request, 60_000)
        ).resolves.toBeNull();
        expect(request.headers.authorization).toBe('Bearer essu_token_1');
      });

      it('refuses when the token cannot cover the call and UIAM revoked the account', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        mockUiam.exchangeServiceAccountToken.mockRejectedValue(
          Boom.forbidden('revoked [secret-upstream-detail]')
        );

        jest.advanceTimersByTime(4 * 60_000 + 1);

        const error = await serviceAccounts
          .refreshFakeRequestBeforeUse(request, 60_000)
          .catch((e: Error) => e);
        expect(error).toBeInstanceOf(ServiceAccountCredentialRefusedError);
        expect((error as Error).message).not.toContain('secret-upstream-detail');
      });
    });

    describe('#releaseFakeRequest', () => {
      it('permanently disables credential replacement and strips the credential', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        mockUiam.exchangeServiceAccountToken.mockClear();

        serviceAccounts.releaseFakeRequest(request);

        jest.advanceTimersByTime(SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS);

        await expect(serviceAccounts.reauthenticateFakeRequest(request)).resolves.toBeNull();
        expect(mockUiam.exchangeServiceAccountToken).not.toHaveBeenCalled();
        // A request kept past its release must not keep acting on the credential it was minted with.
        expect(request.headers.authorization).toBeUndefined();
      });

      it('is a no-op for requests this backend did not mint', () => {
        expect(() =>
          serviceAccounts.releaseFakeRequest(httpServerMock.createFakeKibanaRequest({}))
        ).not.toThrow();
      });
    });

    describe('renewal metrics', () => {
      const workload = { pluginId: 'alerting', workloadType: 'rule' };
      let recordCredentialRefresh: jest.SpyInstance;
      let recordExchangeAttempts: jest.SpyInstance;

      beforeEach(() => {
        recordCredentialRefresh = jest.spyOn(serviceAccountsMetrics, 'recordCredentialRefresh');
        recordExchangeAttempts = jest.spyOn(serviceAccountsMetrics, 'recordExchangeAttempts');
      });

      afterEach(() => {
        recordCredentialRefresh.mockRestore();
        recordExchangeAttempts.mockRestore();
      });

      it('counts a malformed answer as a refusal, then the calls that hit it, as the UIAM backend', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
          workload,
        });
        mockUiam.exchangeServiceAccountToken.mockResolvedValueOnce({ token: '' });
        jest.advanceTimersByTime(SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS);

        await expect(serviceAccounts.reauthenticateFakeRequest(request)).resolves.toBeNull();
        await expect(serviceAccounts.reauthenticateFakeRequest(request)).resolves.toBeNull();

        expect(recordCredentialRefresh.mock.calls).toEqual([
          [
            {
              backend: 'uiam',
              workload,
              trigger: 'reauthenticate',
              result: 'refused',
              errorType: 'exchange_rejected',
            },
          ],
          [{ backend: 'uiam', workload, trigger: 'reauthenticate', result: 'latched' }],
        ]);
      });

      it('counts a renewal whose connection failed once as one mint, and every exchange it started', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
          workload,
        });
        mockUiam.exchangeServiceAccountToken.mockRejectedValueOnce(
          new TypeError('fetch failed', {
            cause: Object.assign(new Error('connect timeout'), { code: 'UND_ERR_CONNECT_TIMEOUT' }),
          })
        );
        jest.advanceTimersByTime(SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS);

        await expect(serviceAccounts.reauthenticateFakeRequest(request)).resolves.toEqual({
          authorization: 'Bearer essu_token_2',
        });
        serviceAccounts.releaseFakeRequest(request);
        serviceAccounts.releaseFakeRequest(request);

        expect(recordCredentialRefresh.mock.calls).toEqual([
          [{ backend: 'uiam', workload, trigger: 'reauthenticate', result: 'minted' }],
        ]);
        expect(recordExchangeAttempts.mock.calls).toEqual([
          [{ backend: 'uiam', workload, attempts: 3 }],
        ]);
      });

      it('counts a self call that reuses the token and one that replaces it under self_call', async () => {
        mockUiam.exchangeServiceAccountToken.mockImplementation(async () => ({
          token: 'essu_token',
          expires_in: 'PT5M',
        }));
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
          workload,
        });

        await serviceAccounts.refreshFakeRequestBeforeUse(request, 60_000);
        jest.advanceTimersByTime(5 * 60 * 1000);
        await serviceAccounts.refreshFakeRequestBeforeUse(request, 60_000);

        expect(recordCredentialRefresh.mock.calls).toEqual([
          [{ backend: 'uiam', workload, trigger: 'self_call', result: 'reused' }],
          [{ backend: 'uiam', workload, trigger: 'self_call', result: 'minted' }],
        ]);
      });
    });

    describe('#getFakeRequestPrincipal', () => {
      it('describes a request this backend minted as a UIAM service account', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });

        expect(serviceAccounts.getFakeRequestPrincipal(request)).toEqual({
          type: 'service_account',
          serviceAccountId: 'service-account-id',
          variant: 'uiam',
        });
      });

      it('returns null for requests this backend did not mint', () => {
        expect(
          serviceAccounts.getFakeRequestPrincipal(httpServerMock.createFakeKibanaRequest({}))
        ).toBeNull();
        expect(
          serviceAccounts.getFakeRequestPrincipal(httpServerMock.createKibanaRequest())
        ).toBeNull();
      });

      it('returns null once the request has been released', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        serviceAccounts.releaseFakeRequest(request);

        expect(serviceAccounts.getFakeRequestPrincipal(request)).toBeNull();
      });

      it('returns null once the request carries a credential other than the one it was minted with', async () => {
        const request = await serviceAccounts.createFakeRequest({
          serviceAccountId: 'service-account-id',
        });
        (request.headers as Record<string, string>).authorization = 'ApiKey someone-else';

        expect(serviceAccounts.getFakeRequestPrincipal(request)).toBeNull();
      });
    });
  });
});
