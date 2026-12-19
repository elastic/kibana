/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClient } from '@kbn/core/server';
import {
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { typeRegistryMock } from '@kbn/core-saved-objects-base-server-mocks';
import type {
  SavedObjectsAuditOutcome,
  SavedObjectsAuditScope,
} from '@kbn/core-saved-objects-server';
import { type AccessPolicy, normalizeAclSource } from '@kbn/ols';

import { type AccessPolicyRegistry, OlsService } from './ols_service';
import { getRecoveryAction } from './recovery';
import { Actions } from '..';
import { licenseMock } from '../../../common/licensing/index.mock';
import { auditLoggerMock, auditServiceMock } from '../../audit/mocks';
import { SavedObjectsOlsExtension } from '../../saved_objects/saved_objects_ols_extension';
import { SavedObjectsSecurityExtension } from '../../saved_objects/saved_objects_security_extension';
import { userProfileServiceMock } from '../../user_profile/user_profile_service.mock';
import { checkPrivilegesFactory } from '../check_privileges';
import { checkSavedObjectsPrivilegesWithRequestFactory } from '../check_saved_objects_privileges';

const APPLICATION = 'kibana-.kibana';
const TYPE = 'widget';
const actions = new Actions();
const RECOVERY_ACTION = getRecoveryAction(actions, TYPE);

const POLICY: AccessPolicy = {
  generalAccess: ['none', 'edit'],
  defaultGeneralAccess: 'edit',
  entryAccess: ['use'],
  operations: {
    view: { access: 'view', privileges: { savedObject: [{ type: TYPE, operation: 'get' }] } },
    edit: { access: 'edit', privileges: { savedObject: [{ type: TYPE, operation: 'update' }] } },
    delete: { access: 'edit', privileges: { savedObject: [{ type: TYPE, operation: 'delete' }] } },
  },
};

/** An object that only its owner, another user, can view. */
const PRIVATE_OBJECT = {
  type: TYPE,
  id: 'private',
  acl: normalizeAclSource({
    acl: { version: 1, owner: { type: 'user', id: 'u_other' }, general: { access: 'none' } },
  }),
};

/**
 * Shows that object-level security (OLS) adds no privilege request to a repository operation, read
 * or write. The security extension's privilege check answers recovery on the side, and the OLS
 * extension reuses that answer, for clients with both extensions. Spaces are disabled, so every
 * check is global.
 */
describe('privilege requests with both Saved Objects extensions', () => {
  const setup = ({ hasRecovery }: { hasRecovery: boolean }) => {
    const clusterClient = elasticsearchServiceMock.createClusterClient();
    const scopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
    clusterClient.asScoped.mockReturnValue(scopedClusterClient);
    const hasPrivileges = scopedClusterClient.asCurrentUser.security.hasPrivileges;
    // Grants every requested privilege, except recovery when the caller lacks it.
    hasPrivileges.mockResponseImplementation((params) => {
      const [{ resources = [], privileges = [] }] = params?.application ?? [{}];
      const answers = Object.fromEntries(
        privileges.map((privilege) => [privilege, hasRecovery || privilege !== RECOVERY_ACTION])
      );
      return {
        body: {
          has_all_requested: Object.values(answers).every(Boolean),
          username: 'user',
          cluster: {},
          index: {},
          application: {
            [APPLICATION]: Object.fromEntries(resources.map((resource) => [resource, answers])),
          },
        },
      };
    });

    const policies: AccessPolicyRegistry = {
      getAccessPolicy: (type: string) => (type === TYPE ? POLICY : undefined),
      getAllTypes: () => [{ name: TYPE }] as ReturnType<AccessPolicyRegistry['getAllTypes']>,
    };
    const userProfiles = userProfileServiceMock.createStart();
    userProfiles.getCurrentProfileId.mockResolvedValue('u_user');

    // The privilege checks answer recovery for the OLS service, which uses the same checks, as in
    // the plugin.
    const services: { ols?: OlsService } = {};
    const { checkPrivilegesWithRequest, checkUserProfilesPrivileges } = checkPrivilegesFactory(
      actions,
      async () => clusterClient,
      APPLICATION,
      () => services.ols
    );
    const olsService = new OlsService({
      enabled: true,
      license: licenseMock.create(),
      spacesEnabled: false,
      clusterClient,
      authz: { actions, checkPrivilegesWithRequest, checkUserProfilesPrivileges },
      audit: auditServiceMock.create(),
      policies,
      userProfiles,
      getAuthenticatedPrincipal: jest.fn().mockReturnValue({ type: 'user', username: 'user' }),
      hasSession: jest.fn().mockResolvedValue(false),
      serviceAccountExists: jest.fn().mockResolvedValue(true),
      logger: loggingSystemMock.createLogger(),
    });
    services.ols = olsService;

    // Both extensions serve the same request, as a scoped Saved Objects client does.
    const request = httpServerMock.createKibanaRequest();
    const auditLogger = auditLoggerMock.create();
    const securityExtension = new SavedObjectsSecurityExtension({
      actions,
      auditLogger,
      errors: {
        decorateForbiddenError: jest.fn((error) => error),
        decorateGeneralError: jest.fn((error) => error),
      } as unknown as SavedObjectsClient['errors'],
      checkPrivileges: checkSavedObjectsPrivilegesWithRequestFactory(
        checkPrivilegesWithRequest,
        () => undefined
      )(request),
      getCurrentUser: jest.fn(),
      typeRegistry: typeRegistryMock.create(),
    });
    const olsExtension = new SavedObjectsOlsExtension(
      olsService.asScoped(request),
      auditLogger,
      loggingSystemMock.createLogger()
    );

    return { hasPrivileges, userProfiles, securityExtension, olsExtension };
  };

  const createAuditScope = (): SavedObjectsAuditScope => {
    const commits: Array<(outcome: SavedObjectsAuditOutcome) => void> = [];
    return { defer: (commit: (outcome: SavedObjectsAuditOutcome) => void) => commits.push(commit) };
  };

  const getPrivateObject = async (
    { securityExtension, olsExtension }: ReturnType<typeof setup>,
    id = PRIVATE_OBJECT.id
  ) => {
    // The repository's order: RBAC first, then OLS on the object it found.
    const auditScope = createAuditScope();
    const rbac = await securityExtension.authorizeGet({
      namespace: undefined,
      object: { type: TYPE, id, existingNamespaces: [] },
      objectNotFound: false,
      auditScope,
    });
    const decisions = await olsExtension.authorizeObjects({
      operation: 'view',
      namespace: undefined,
      objects: [{ ...PRIVATE_OBJECT, id }],
      auditScope,
    });
    return { rbac, decision: decisions.get(`${TYPE}:${id}`) };
  };

  it.each([
    [true, 'allowed'],
    [false, 'not_found'],
  ])(
    'makes one request for a get, from a cold start (recovery: %s)',
    async (hasRecovery, status) => {
      const context = setup({ hasRecovery });

      const { rbac, decision } = await getPrivateObject(context);

      expect(context.hasPrivileges).toHaveBeenCalledTimes(1);
      expect(context.hasPrivileges.mock.calls[0][0]?.application?.[0].privileges).toContain(
        RECOVERY_ACTION
      );
      expect(decision).toMatchObject({ status });
      // Lacking only recovery, the caller stays fully authorized for what it asked.
      expect(rbac.status).toBe('fully_authorized');
    }
  );

  it.each([true, false])('makes one request for a find (recovery: %s)', async (hasRecovery) => {
    const { hasPrivileges, securityExtension, olsExtension } = setup({ hasRecovery });

    await securityExtension.authorizeFind({
      namespaces: new Set(['default']),
      types: new Set([TYPE]),
    });
    const filters = await olsExtension.getReadFilters({
      namespacesByType: new Map([[TYPE, ['default']]]),
    });

    expect(hasPrivileges).toHaveBeenCalledTimes(1);
    expect(filters.has(TYPE)).toBe(true);
  });

  describe('writes', () => {
    /** Each write as the repository runs it: RBAC first, then OLS on the object it read. */
    const WRITES = [
      {
        name: 'an overwrite',
        operation: 'edit',
        authorize: (
          { securityExtension }: ReturnType<typeof setup>,
          auditScope: SavedObjectsAuditScope
        ) =>
          securityExtension.authorizeCreate({
            namespace: undefined,
            object: { type: TYPE, id: PRIVATE_OBJECT.id, existingNamespaces: [] },
            auditScope,
          }),
      },
      {
        name: 'an update',
        operation: 'edit',
        authorize: (
          { securityExtension }: ReturnType<typeof setup>,
          auditScope: SavedObjectsAuditScope
        ) =>
          securityExtension.authorizeUpdate({
            namespace: undefined,
            object: { type: TYPE, id: PRIVATE_OBJECT.id, existingNamespaces: [] },
            auditScope,
          }),
      },
      {
        name: 'a delete',
        operation: 'delete',
        authorize: (
          { securityExtension }: ReturnType<typeof setup>,
          auditScope: SavedObjectsAuditScope
        ) =>
          securityExtension.authorizeDelete({
            namespace: undefined,
            object: { type: TYPE, id: PRIVATE_OBJECT.id },
            auditScope,
          }),
      },
    ] as const;

    it.each(
      WRITES.flatMap((write) => [true, false].map((hasRecovery) => ({ ...write, hasRecovery })))
    )(
      'makes one request for $name of an existing object (recovery: $hasRecovery)',
      async ({ authorize, operation, hasRecovery }) => {
        const context = setup({ hasRecovery });
        const auditScope = createAuditScope();

        await authorize(context, auditScope);
        const decisions = await context.olsExtension.authorizeObjects({
          operation,
          namespace: undefined,
          objects: [PRIVATE_OBJECT],
          auditScope,
        });

        expect(context.hasPrivileges).toHaveBeenCalledTimes(1);
        expect(context.hasPrivileges.mock.calls[0][0]?.application?.[0].privileges).toContain(
          RECOVERY_ACTION
        );
        // Recovery lets the caller view the object, but not edit or delete it, so the write is
        // forbidden. Without recovery the caller cannot view it, so it is reported as missing.
        expect(decisions.get(`${TYPE}:${PRIVATE_OBJECT.id}`)).toMatchObject({
          status: hasRecovery ? 'forbidden' : 'not_found',
        });
      }
    );

    it('makes one request for a create, including the initial ACL', async () => {
      const context = setup({ hasRecovery: false });

      await context.securityExtension.authorizeCreate({
        namespace: undefined,
        object: { type: TYPE, id: 'new', existingNamespaces: [] },
        auditScope: createAuditScope(),
      });
      const acl = await context.olsExtension.getInitialAcl({
        type: TYPE,
        id: 'new',
        namespace: undefined,
      });

      expect(context.hasPrivileges).toHaveBeenCalledTimes(1);
      expect(acl).toMatchObject({ owner: { type: 'user', id: 'u_user' } });
    });
  });

  it('resolves the principal once for several decisions in one request', async () => {
    const context = setup({ hasRecovery: false });

    await getPrivateObject(context, 'first');
    await getPrivateObject(context, 'second');

    expect(context.userProfiles.getCurrentProfileId).toHaveBeenCalledTimes(1);
  });
});
