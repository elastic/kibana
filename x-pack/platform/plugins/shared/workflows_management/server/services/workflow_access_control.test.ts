/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { coreMock, httpServerMock, securityServiceMock } from '@kbn/core/server/mocks';
import { InvalidAccessControlError } from '@kbn/entity-access-control';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { WorkflowsManagementApiActions } from '@kbn/workflows';
import { WorkflowNotFoundError } from '@kbn/workflows/common/errors';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import { WorkflowConflictError } from '@kbn/workflows-yaml';
import {
  assertWorkflowOperation,
  EPHEMERAL_WORKFLOW_ID,
  INTERNAL_TEST_WORKFLOW_ID,
  WorkflowAccessControlService,
} from './workflow_access_control';
import { WorkflowAccessDeniedError } from './workflow_access_denied_error';
import { WorkflowIdentities } from './workflow_identities';
import { transformStorageDocumentToWorkflowDto } from '../api/lib/workflow_dto_transform';
import type { WorkflowProperties } from '../storage/workflow_storage';

const makeDocument = (): WorkflowProperties => ({
  name: 'Private workflow',
  enabled: true,
  tags: [],
  triggerTypes: ['manual'],
  yaml: 'name: Private workflow',
  definition: null,
  createdBy: 'alice',
  lastUpdatedBy: 'alice',
  spaceId: 'default',
  deleted_at: null,
  valid: true,
  created_at: '2026-09-10T00:00:00.000Z',
  updated_at: '2026-09-10T00:00:00.000Z',
  workflowUid: 'wf-uid-1',
  owner_id: 'owner',
  access_control: { access_mode: 'private', entries: [] },
});

describe('WorkflowAccessControlService', () => {
  let request: ReturnType<typeof httpServerMock.createKibanaRequest>;
  let core: ReturnType<typeof coreMock.createStart>;
  let document: WorkflowProperties;
  let service: WorkflowAccessControlService;
  let crud: ConstructorParameters<typeof WorkflowAccessControlService>[1];
  let authz: ReturnType<typeof securityMock.createStart>['authz'];
  const atSpace = jest.fn();
  const globally = jest.fn();

  beforeEach(() => {
    request = httpServerMock.createKibanaRequest();
    core = coreMock.createStart();
    core.userProfile.getCurrentProfileId.mockResolvedValue('owner');
    document = makeDocument();
    authz = securityMock.createStart().authz;
    globally.mockReset().mockImplementation(async () => ({
      hasAllRequested:
        core.security.authc.getCurrentUser(request)?.roles.includes('superuser') ?? false,
      username: 'user',
      privileges: { kibana: [], elasticsearch: { cluster: {}, index: {} } },
    }));
    authz.checkPrivilegesWithRequest.mockReturnValue({
      globally,
      atSpace: jest.fn(),
      atSpaces: jest.fn(),
    });
    jest.spyOn(authz.actions.api, 'get').mockImplementation((subject: string) => `api:${subject}`);
    atSpace.mockReset().mockResolvedValue({ hasPrivilegeUids: ['reader'] });
    authz.checkUserProfilesPrivileges.mockReturnValue({ atSpace });
    crud = {
      getWorkflowDocumentWithVersion: jest.fn(async () => ({
        source: document,
        seqNo: 1,
        primaryTerm: 1,
      })),
      writeWorkflowDocumentWithOcc: jest.fn(async (_id, _spaceId, { document: updated }) => {
        document = updated;
        return document;
      }),
    };
    service = new WorkflowAccessControlService(core, crud, authz);
  });

  describe('Run as permissions', () => {
    const owner = { profile_uid: 'owner', username: 'alice', realm: 'native1' };
    const check = jest.fn();
    const update = `api:${WorkflowsManagementApiActions.update}`;
    const setPrivileges = (canUpdate: boolean, canBind: boolean) => {
      check.mockResolvedValue({
        privileges: {
          kibana: [{ privilege: update, authorized: canUpdate }],
          elasticsearch: { cluster: [{ privilege: 'manage_security', authorized: canBind }] },
        },
      });
    };

    beforeEach(() => {
      request = httpServerMock.createKibanaRequest({ spaceId: 'test-space' });
      check.mockReset();
      authz.checkPrivilegesWithRequest.mockReturnValue({
        globally,
        atSpace: check,
        atSpaces: jest.fn(),
      });
      setPrivileges(true, true);
      document.run_as_owner = owner;
      jest
        .mocked(core.security.authc.getPrincipal)
        .mockReturnValue({ type: 'user', username: 'alice', userProfileId: 'owner' });
      jest
        .mocked(core.security.authc.getCurrentUser)
        .mockReturnValue(securityServiceMock.createMockAuthenticatedUser({ username: 'alice' }));
    });

    it('reads stored owners even with the feature off and checks privileges only once per list', async () => {
      setPrivileges(true, false);
      const results = await Promise.all([
        service.toDto(document, request),
        service.toDto(document, request),
      ]);
      expect(check).toHaveBeenCalledTimes(1);
      expect(check).toHaveBeenCalledWith('test-space', {
        kibana: [update],
        elasticsearch: { cluster: ['manage_security'], index: {} },
      });
      expect(results[0].run_as_permissions).toEqual({
        owner: { allowed: false },
        initiator: { allowed: false },
        service_account: { allowed: false, reason: 'needs_bind_permission' },
      });
    });

    it('allows only the supported mode for a creator with the flag enabled', async () => {
      const enabled = new WorkflowAccessControlService(
        core,
        crud,
        authz,
        new WorkflowIdentities(() => core, true)
      );
      expect((await enabled.toDto(document, request)).run_as_permissions).toEqual({
        owner: { allowed: true },
        initiator: { allowed: false },
        service_account: { allowed: true },
      });
    });

    it.each([false, true])(
      'distinguishes the creator from another editor or admin (admin=%s)',
      async (admin) => {
        core.userProfile.getCurrentProfileId.mockResolvedValue('other');
        jest
          .mocked(core.security.authc.getPrincipal)
          .mockReturnValue({ type: 'user', username: 'alice', userProfileId: 'other' });
        globally.mockResolvedValue({ hasAllRequested: admin });
        document.access_control = { access_mode: 'public', entries: [] };
        const dto = await service.toDto(document, request);
        if (admin) {
          expect(dto.run_as_owner).toEqual(owner);
        } else {
          expect(dto).not.toHaveProperty('run_as_owner');
        }
        expect(dto.run_as_permissions).toEqual({
          owner: { allowed: false, reason: 'not_owner' },
          initiator: { allowed: false, reason: 'not_owner' },
          service_account: { allowed: true },
        });
      }
    );

    it('requires the update privilege in addition to edit access and bind', async () => {
      setPrivileges(false, true);
      const dto = await service.toDto(document, request);
      expect(dto.permissions.edit).toBe(true);
      expect(dto.run_as_permissions?.service_account.allowed).toBe(false);
      expect(dto.run_as_permissions?.owner.allowed).toBe(false);
    });

    it('fails closed on inconclusive privilege checks without failing the read', async () => {
      check.mockRejectedValue(new Error('unavailable'));
      const dto = await service.toDto(document, request);
      expect(dto.run_as_permissions?.service_account.allowed).toBe(false);
      expect(dto.run_as_permissions?.initiator.allowed).toBe(false);
    });

    it('lets the legacy ACL owner_id opt in without inferring from createdBy or corrupt user modes', async () => {
      const legacy = makeDocument();
      expect(await service.toDto(legacy, request)).not.toHaveProperty('run_as_permissions');
      const enabled = new WorkflowAccessControlService(
        core,
        crud,
        authz,
        new WorkflowIdentities(() => core, true)
      );
      const asOwner = await enabled.toDto(legacy, request);
      expect(asOwner.run_as_permissions?.owner).toEqual({ allowed: true });
      expect(asOwner.run_as_permissions?.service_account.allowed).toBe(true);

      const asOther = await enabled.toDto({ ...legacy, owner_id: 'other-owner' }, request);
      expect(asOther.run_as_permissions?.owner).toEqual({
        allowed: false,
        reason: 'not_owner',
      });

      const noAclOwner = await enabled.toDto({ ...legacy, owner_id: undefined }, request);
      expect(noAclOwner.run_as_permissions?.owner).toEqual({
        allowed: false,
        reason: 'owner_has_no_profile',
      });

      const corruptOwnerMode = await enabled.toDto(
        {
          ...legacy,
          definition: { ...legacy.definition!, settings: { run_as: 'owner' } },
        },
        request
      );
      expect(corruptOwnerMode.run_as_permissions?.owner).toEqual({
        allowed: false,
        reason: 'owner_has_no_profile',
      });

      const corruptInvalidDraft = await enabled.toDto(
        {
          ...legacy,
          definition: null,
          yaml: 'name: Draft\nsettings:\n  run_as: owner\n',
        },
        request
      );
      expect(corruptInvalidDraft.run_as_permissions?.owner).toEqual({
        allowed: false,
        reason: 'owner_has_no_profile',
      });

      const globalDto = transformStorageDocumentToWorkflowDto('wf-global', {
        ...legacy,
        spaceId: GLOBAL_WORKFLOW_SPACE_ID,
      });
      expect(globalDto).not.toHaveProperty('spaceId');
      const globalWorkflow = await enabled.toDto(globalDto, request, 'default');
      expect(globalWorkflow.run_as_permissions).toEqual({
        owner: { allowed: false },
        initiator: { allowed: false },
        service_account: { allowed: false },
      });

      const missingUid = await enabled.toDto({ ...legacy, workflowUid: undefined }, request);
      expect(missingUid.run_as_permissions?.owner).toEqual({
        allowed: false,
        reason: 'missing_workflow_uid',
      });
      expect(missingUid.run_as_permissions?.initiator).toEqual({
        allowed: false,
        reason: 'missing_workflow_uid',
      });
      expect(missingUid.run_as_permissions?.service_account.allowed).toBe(true);
    });
  });

  describe('audit logging', () => {
    it.each(['read', 'edit', 'execute', 'manage'] as const)(
      'records denied %s access',
      async (operation) => {
        core.userProfile.getCurrentProfileId.mockResolvedValue('outsider');
        await expect(
          service.assertAccess({ ...document, id: 'id' }, operation, request)
        ).rejects.toBeInstanceOf(WorkflowNotFoundError);
        expect(core.security.audit.asScoped(request).log).toHaveBeenCalledWith(
          expect.objectContaining({
            message: expect.stringContaining(`"operation":"${operation}"`),
            event: expect.objectContaining({
              action: 'workflow_access_control_denied',
              outcome: 'failure',
            }),
            kibana: { space_id: 'default' },
          })
        );
      }
    );

    it('does not audit DTO mapping for hidden documents', async () => {
      core.userProfile.getCurrentProfileId.mockResolvedValue('outsider');
      const result = await service.toDto(document, request);
      expect(result.permissions.read).toBe(false);
      expect(core.security.audit.asScoped(request).log).not.toHaveBeenCalled();
    });

    it('does not audit search filters or mapped rows for an administrator', async () => {
      core.userProfile.getCurrentProfileId.mockResolvedValue('admin');
      jest
        .spyOn(core.security.authc, 'getCurrentUser')
        .mockReturnValue(securityServiceMock.createMockAuthenticatedUser({ roles: ['superuser'] }));
      expect(await service.readFilter(request)).toEqual({ match_all: {} });
      expect(await service.executionFilter('default', request)).toEqual({ match_all: {} });
      for (let index = 0; index < 100; index++) {
        const result = await service.toDto({ ...document, id: String(index) }, request);
        expect(result.permissions.read).toBe(true);
      }
      expect(globally).toHaveBeenCalledTimes(1);
      expect(core.security.audit.asScoped(request).log).not.toHaveBeenCalled();
    });

    it('does not report an override for an administrator who created an ownerless workflow', async () => {
      jest.spyOn(core.security.authc, 'getCurrentUser').mockReturnValue(
        securityServiceMock.createMockAuthenticatedUser({
          username: 'alice',
          roles: ['superuser'],
        })
      );
      await service.assertAccess(
        { ...document, id: 'legacy', owner_id: undefined, access_control: undefined },
        'manage',
        request
      );
      expect(core.security.audit.asScoped(request).log).not.toHaveBeenCalled();
    });

    it('does not label the managed-workflow restriction as an ACL denial', async () => {
      document.managed = true;
      await expect(
        service.update('id', 'default', { access_mode: 'private' }, request)
      ).rejects.toThrow(WorkflowAccessDeniedError);
      expect(core.security.audit.asScoped(request).log).not.toHaveBeenCalled();
    });

    it('can suppress override events for user suggestions', async () => {
      core.userProfile.getCurrentProfileId.mockResolvedValue('admin');
      jest
        .spyOn(core.security.authc, 'getCurrentUser')
        .mockReturnValue(securityServiceMock.createMockAuthenticatedUser({ roles: ['superuser'] }));
      await service.assertAccess({ ...document, id: 'id' }, 'manage', request, {
        auditOverride: false,
      });
      expect(core.security.audit.asScoped(request).log).not.toHaveBeenCalled();
      await service.assertAccess({ ...document, id: 'id' }, 'manage', request);
      expect(core.security.audit.asScoped(request).log).toHaveBeenCalledTimes(1);
    });

    it('still records a denial when override auditing is suppressed', async () => {
      core.userProfile.getCurrentProfileId.mockResolvedValue('outsider');
      await expect(
        service.assertAccess({ ...document, id: 'id' }, 'manage', request, { auditOverride: false })
      ).rejects.toThrow(WorkflowNotFoundError);
      expect(core.security.audit.asScoped(request).log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'workflow_access_control_denied' }),
        })
      );
    });

    it('records the stored grant change and preserves the owner', async () => {
      await service.update(
        'id',
        'default',
        {
          access_mode: 'private',
          entries: [{ type: 'user', id: 'reader', role: 'viewer' }],
        },
        request
      );
      const audit = core.security.audit.asScoped(request).log;
      expect(audit).toHaveBeenCalledTimes(2);
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'workflow_access_control_update',
            outcome: 'success',
          }),
        })
      );
      expect(jest.mocked(audit).mock.calls[0][0]?.message).toContain('"entry_count":1');
      expect(jest.mocked(audit).mock.calls[1][0]?.message).toContain(
        '"user_id":"reader","previous_role":null,"role":"viewer"'
      );
    });

    it('does not report an access change when storage rejects the write', async () => {
      jest
        .mocked(crud.writeWorkflowDocumentWithOcc)
        .mockRejectedValue(new WorkflowConflictError('conflict', 'id'));
      await expect(
        service.update('id', 'default', { access_mode: 'public' }, request)
      ).rejects.toThrow('conflict');
      expect(core.security.audit.asScoped(request).log).not.toHaveBeenCalled();
    });

    it.each([false, true])(
      'records an override only when the admin needs it (owner=%s)',
      async (isOwner) => {
        core.userProfile.getCurrentProfileId.mockResolvedValue(isOwner ? 'owner' : 'admin');
        jest
          .spyOn(core.security.authc, 'getCurrentUser')
          .mockReturnValue(
            securityServiceMock.createMockAuthenticatedUser({ roles: ['superuser'] })
          );
        await service.assertAccess({ ...document, id: 'id' }, 'manage', request);
        const audit = core.security.audit.asScoped(request).log;
        expect(audit).toHaveBeenCalledTimes(isOwner ? 0 : 1);
        if (!isOwner)
          expect(audit).toHaveBeenCalledWith(
            expect.objectContaining({
              event: expect.objectContaining({
                action: 'workflow_access_control_admin_override',
                outcome: 'success',
              }),
            })
          );
      }
    );
  });

  describe('administrator override', () => {
    beforeEach(() => {
      core.userProfile.getCurrentProfileId.mockResolvedValue('admin');
      jest
        .spyOn(core.security.authc, 'getCurrentUser')
        .mockReturnValue(securityServiceMock.createMockAuthenticatedUser({ roles: ['superuser'] }));
    });

    it('exposes private workflows, their ACL, and history to an administrator', async () => {
      const result = await service.toDto(document, request);
      expect(result.owner_id).toBe('owner');
      expect(result.access_control).toEqual(document.access_control);
      expect(result.permissions).toEqual({ read: true, execute: false, edit: false, manage: true });
      expect(await service.readFilter(request)).toEqual({ match_all: {} });
      expect(await service.executionFilter('default', request)).toEqual({ match_all: {} });
      expect(core.elasticsearch.client.asInternalUser.openPointInTime).not.toHaveBeenCalled();
    });

    it('does not use the override for execution or draft tests', async () => {
      await expect(
        service.assertAccess({ ...document, id: 'id' }, 'edit', request)
      ).rejects.toBeInstanceOf(WorkflowAccessDeniedError);
      await expect(
        service.assertAccess({ ...document, id: 'id' }, 'execute', request)
      ).rejects.toBeInstanceOf(WorkflowAccessDeniedError);
      await expect(
        service.assertAccess({ ...document, id: 'id' }, 'edit', request, {
          allowAdminOverride: false,
        })
      ).rejects.toBeInstanceOf(WorkflowAccessDeniedError);
    });

    it('changes access without replacing the owner or dropping the admin grant', async () => {
      atSpace.mockResolvedValue({ hasPrivilegeUids: ['admin', 'reader'] });
      const result = await service.update(
        'id',
        'default',
        {
          access_mode: 'private',
          entries: [
            { type: 'user', id: 'owner', role: 'viewer' },
            { type: 'user', id: 'admin', role: 'editor' },
            { type: 'user', id: 'reader', role: 'viewer' },
          ],
        },
        request
      );
      expect(result.owner_id).toBe('owner');
      expect(result.access_control?.entries.map(({ id }) => id)).toEqual(['admin', 'reader']);
      expect(authz.checkUserProfilesPrivileges).toHaveBeenCalledWith(new Set(['admin']));
      expect(authz.checkUserProfilesPrivileges).not.toHaveBeenCalledWith(new Set(['owner']));
    });

    it('can recover an owned workflow without a current profile', async () => {
      core.userProfile.getCurrentProfileId.mockResolvedValue(null);
      await expect(
        service.update('id', 'default', { access_mode: 'public' }, request)
      ).resolves.toMatchObject({
        owner_id: 'owner',
        access_control: { access_mode: 'public' },
      });
    });

    it('claims an ownerless legacy workflow', async () => {
      delete document.owner_id;
      delete document.access_control;
      await expect(
        service.update('id', 'default', { access_mode: 'private' }, request)
      ).resolves.toMatchObject({
        owner_id: 'admin',
        access_control: { access_mode: 'private' },
      });
    });

    it.each([undefined, { access_mode: 'public' as const, entries: [] }])(
      'leaves a public workflow ownerless and preserves creator access',
      async (accessControl) => {
        delete document.owner_id;
        document.access_control = accessControl;
        const result = await service.update('id', 'default', { access_mode: 'public' }, request);
        expect(result.owner_id).toBeUndefined();
        expect(document.owner_id).toBeUndefined();
        jest
          .spyOn(core.security.authc, 'getCurrentUser')
          .mockReturnValue(
            securityServiceMock.createMockAuthenticatedUser({ username: 'alice', roles: [] })
          );
        core.userProfile.getCurrentProfileId.mockResolvedValue('alice-profile');
        const creatorRequest = httpServerMock.createKibanaRequest();
        expect((await service.permissions(document, creatorRequest)).manage).toBe(true);
        const claimed = await service.update(
          'id',
          'default',
          { access_mode: 'private' },
          creatorRequest
        );
        expect(claimed.owner_id).toBe('alice-profile');
      }
    );

    it('still rejects new grants without recipient RBAC', async () => {
      atSpace.mockResolvedValue({ hasPrivilegeUids: [] });
      await expect(
        service.update(
          'id',
          'default',
          {
            access_mode: 'private',
            entries: [{ type: 'user', id: 'reader', role: 'viewer' }],
          },
          request
        )
      ).rejects.toBeInstanceOf(InvalidAccessControlError);
      expect(crud.writeWorkflowDocumentWithOcc).not.toHaveBeenCalled();
    });

    it('does not change managed workflow sharing', async () => {
      document.managed = true;
      await expect(
        service.update('id', 'default', { access_mode: 'public' }, request)
      ).rejects.toBeInstanceOf(WorkflowAccessDeniedError);
      expect(crud.writeWorkflowDocumentWithOcc).not.toHaveBeenCalled();
      expect(core.security.audit.asScoped(request).log).not.toHaveBeenCalled();
    });

    it('does not apply the override to a read without caller context', async () => {
      expect(await service.permissions(document)).toEqual({
        read: false,
        execute: false,
        edit: false,
        manage: false,
      });
    });
  });

  it.each(['public', 'private'] as const)(
    'redacts %s ACL recipients from non-managers',
    async (mode) => {
      for (const role of ['viewer', 'executor', 'editor'] as const) {
        document.access_control = {
          access_mode: mode,
          entries: [{ type: 'user', id: 'reader', role, added_at: '2026-09-10' }],
        };
        core.userProfile.getCurrentProfileId.mockResolvedValue('reader');
        const result = await service.toDto(document, request);
        expect(result).not.toHaveProperty('owner_id');
        expect(result).not.toHaveProperty('access_control');
        expect(result.permissions).toMatchObject({ read: true, manage: false });
        expect(result.permissions.execute).toBe(mode === 'public' || role !== 'viewer');
        expect(document.access_control.entries).toHaveLength(1);
      }
    }
  );

  it('retains the full ACL for its owner', async () => {
    const result = await service.toDto(document, request);
    expect(result.owner_id).toBe('owner');
    expect(result.access_control).toEqual(document.access_control);
    expect(result.permissions.manage).toBe(true);
  });

  it.each(['alice', 'bob'])(
    'only lets the creator claim a legacy workflow: %s',
    async (username) => {
      delete document.owner_id;
      delete document.access_control;
      jest
        .spyOn(core.security.authc, 'getCurrentUser')
        .mockReturnValue(securityMock.createMockAuthenticatedUser({ username }));
      const update = service.update('id', 'default', { access_mode: 'private' }, request);

      if (username === 'alice') {
        await expect(update).resolves.toMatchObject({
          owner_id: 'owner',
          access_control: { access_mode: 'private', entries: [] },
        });
      } else {
        await expect(update).rejects.toBeInstanceOf(WorkflowAccessDeniedError);
        expect(crud.writeWorkflowDocumentWithOcc).not.toHaveBeenCalled();
      }
    }
  );

  it('lets the owner share without changing the workflow definition', async () => {
    const identity = {
      run_as_owner: { username: 'alice', realm: 'native', profile_uid: 'owner' },
      run_as_activation_id: 'current',
    };
    Object.assign(document, identity);
    const result = await service.update(
      'id',
      'default',
      { access_mode: 'private', entries: [{ type: 'user', id: 'reader', role: 'viewer' }] },
      request
    );
    expect(result.access_control?.entries).toEqual([
      { type: 'user', id: 'reader', role: 'viewer', added_at: expect.any(String) },
    ]);
    expect(result.lastUpdatedAt).toBe(document.updated_at);
    expect(result.lastUpdatedBy).toBe(document.lastUpdatedBy);
    expect(document).toMatchObject(identity);
    expect(result.owner_id).toBe('owner');
    expect(document.yaml).toBe('name: Private workflow');
    expect(document.owner_id).toBe('owner');
  });

  it('returns access metadata and current permissions from the stored workflow', async () => {
    document.version = 7;
    const result = await service.update('id', 'default', { access_mode: 'public' }, request);
    expect(result).toEqual({
      owner_id: 'owner',
      access_control: document.access_control,
      permissions: { read: true, execute: true, edit: true, manage: true },
      lastUpdatedAt: document.updated_at,
      lastUpdatedBy: document.lastUpdatedBy,
      version: 7,
    });
    expect(result).not.toHaveProperty('yaml');
    expect(result).not.toHaveProperty('definition');
  });

  it('does not allow an editor to change access', async () => {
    document.access_control = {
      access_mode: 'private',
      entries: [
        { type: 'user', id: 'editor', role: 'editor', added_at: '2026-09-10T00:00:00.000Z' },
      ],
    };
    core.userProfile.getCurrentProfileId.mockResolvedValue('editor');
    await expect(
      service.update('id', 'default', { access_mode: 'public', entries: [] }, request)
    ).rejects.toBeInstanceOf(WorkflowAccessDeniedError);
    expect(document.access_control.access_mode).toBe('private');
  });

  it.each([
    ['viewer', ['api:workflowsManagement:read']],
    ['executor', ['api:workflowsManagement:read', 'api:workflowsManagement:execute']],
    [
      'editor',
      [
        'api:workflowsManagement:read',
        'api:workflowsManagement:execute',
        'api:workflowsManagement:update',
      ],
    ],
  ] as const)('checks the RBAC required for %s in the workflow space', async (role, privileges) => {
    await service.update(
      'id',
      'default',
      {
        access_mode: 'private',
        entries: [{ type: 'user', id: 'reader', role }],
      },
      request
    );
    expect(authz.checkUserProfilesPrivileges).toHaveBeenCalledWith(new Set(['reader']));
    expect(atSpace).toHaveBeenCalledWith('default', { kibana: privileges });
  });

  it.each(['viewer', 'executor', 'editor'] as const)(
    'refuses %s grants when the recipient lacks RBAC',
    async (role) => {
      atSpace.mockResolvedValue({ hasPrivilegeUids: [] });
      await expect(
        service.update(
          'id',
          'default',
          {
            access_mode: 'private',
            entries: [{ type: 'user', id: 'reader', role }],
          },
          request
        )
      ).rejects.toBeInstanceOf(InvalidAccessControlError);
      expect(document.access_control?.entries).toEqual([]);
    }
  );

  it.each(['viewer', 'executor', 'editor'] as const)(
    'removes another recipient while an unchanged %s lacks RBAC',
    async (role) => {
      document.access_control = {
        access_mode: 'private',
        entries: [
          { type: 'user', id: 'reader', role, added_at: '2026-09-10' },
          { type: 'user', id: 'removed', role: 'viewer', added_at: '2026-09-10' },
        ],
      };
      atSpace.mockResolvedValue({ hasPrivilegeUids: [] });
      const result = await service.update(
        'id',
        'default',
        {
          access_mode: 'private',
          entries: [{ type: 'user', id: 'reader', role }],
        },
        request
      );
      expect(result.access_control?.entries.map(({ id }) => id)).toEqual(['reader']);
      expect(authz.checkUserProfilesPrivileges).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['editor', 'executor'],
    ['editor', 'viewer'],
    ['executor', 'viewer'],
  ] as const)('allows a decrease from %s to %s without RBAC', async (previous, role) => {
    document.access_control = {
      access_mode: 'private',
      entries: [{ type: 'user', id: 'reader', role: previous, added_at: '2026-09-10' }],
    };
    atSpace.mockResolvedValue({ hasPrivilegeUids: [] });
    const result = await service.update(
      'id',
      'default',
      {
        access_mode: 'private',
        entries: [{ type: 'user', id: 'reader', role }],
      },
      request
    );
    expect(result.access_control?.entries[0].role).toBe(role);
    expect(authz.checkUserProfilesPrivileges).not.toHaveBeenCalled();
  });

  it.each(['executor', 'editor'] as const)(
    'rejects an increase to %s without RBAC',
    async (role) => {
      document.access_control = {
        access_mode: 'private',
        entries: [{ type: 'user', id: 'reader', role: 'viewer', added_at: '2026-09-10' }],
      };
      atSpace.mockResolvedValue({ hasPrivilegeUids: [] });
      await expect(
        service.update(
          'id',
          'default',
          {
            access_mode: 'private',
            entries: [{ type: 'user', id: 'reader', role }],
          },
          request
        )
      ).rejects.toBeInstanceOf(InvalidAccessControlError);
      expect(document.access_control.entries[0].role).toBe('viewer');
    }
  );

  it('rejects a concurrent removal conflict without restoring the removed grant', async () => {
    document.access_control = {
      access_mode: 'private',
      entries: [{ type: 'user', id: 'reader', role: 'viewer', added_at: '2026-09-10' }],
    };
    const previousDocument = document;
    jest.mocked(crud.writeWorkflowDocumentWithOcc).mockImplementation(async () => {
      document = makeDocument();
      throw new WorkflowConflictError('Workflow was updated concurrently.', 'id');
    });
    atSpace.mockResolvedValue({ hasPrivilegeUids: [] });
    await expect(
      service.update(
        'id',
        'default',
        {
          access_mode: 'private',
          entries: [{ type: 'user', id: 'reader', role: 'viewer' }],
        },
        request
      )
    ).rejects.toBeInstanceOf(WorkflowConflictError);
    expect(crud.getWorkflowDocumentWithVersion).toHaveBeenCalledTimes(1);
    expect(crud.writeWorkflowDocumentWithOcc).toHaveBeenCalledTimes(1);
    expect(crud.writeWorkflowDocumentWithOcc).toHaveBeenCalledWith(
      'id',
      'default',
      expect.objectContaining({ ifSeqNo: 1, ifPrimaryTerm: 1, request, previousDocument })
    );
    expect(atSpace).not.toHaveBeenCalled();
    expect(document.access_control?.entries).toEqual([]);
  });

  it('does not save a grant when the privilege check fails', async () => {
    atSpace.mockRejectedValue(new Error('Privilege check failed'));
    await expect(
      service.update(
        'id',
        'default',
        {
          access_mode: 'private',
          entries: [{ type: 'user', id: 'reader', role: 'viewer' }],
        },
        request
      )
    ).rejects.toThrow('Privilege check failed');
    expect(document.access_control?.entries).toEqual([]);
  });

  it('requires every recipient in the same role to have RBAC', async () => {
    await expect(
      service.update(
        'id',
        'default',
        {
          access_mode: 'private',
          entries: [
            { type: 'user', id: 'reader', role: 'viewer' },
            { type: 'user', id: 'without-access', role: 'viewer' },
          ],
        },
        request
      )
    ).rejects.toBeInstanceOf(InvalidAccessControlError);
    expect(document.access_control?.entries).toEqual([]);
  });

  it('refuses grants when the Security privilege service is unavailable', async () => {
    service = new WorkflowAccessControlService(core, crud);
    await expect(
      service.update(
        'id',
        'default',
        {
          access_mode: 'private',
          entries: [{ type: 'user', id: 'reader', role: 'viewer' }],
        },
        request
      )
    ).rejects.toBeInstanceOf(InvalidAccessControlError);
    expect(document.access_control?.entries).toEqual([]);
  });

  it('allows making a workflow public after a recipient loses RBAC', async () => {
    atSpace.mockResolvedValue({ hasPrivilegeUids: [] });
    await service.update(
      'id',
      'default',
      {
        access_mode: 'public',
        entries: [{ type: 'user', id: 'reader', role: 'viewer' }],
      },
      request
    );
    expect(document.access_control?.access_mode).toBe('public');
    expect(atSpace).not.toHaveBeenCalled();
  });

  it.each(['read', 'edit', 'execute'] as const)(
    'does not require an ACL profile for public %s',
    async (operation) => {
      document.access_control = { access_mode: 'public', entries: [] };
      core.userProfile.getCurrentProfileId.mockResolvedValue(null);
      await expect(
        service.assertAccess({ ...document, id: 'id' }, operation, request)
      ).resolves.toBeUndefined();
      expect(() => assertWorkflowOperation(document, operation, undefined)).not.toThrow();
    }
  );

  it('refuses access updates without a profile', async () => {
    core.userProfile.getCurrentProfileId.mockResolvedValue(null);
    await expect(
      service.update('id', 'default', { access_mode: 'public', entries: [] }, request)
    ).rejects.toBeInstanceOf(WorkflowNotFoundError);
  });

  it('allows only the owner to manage public workflow access', () => {
    document.access_control = { access_mode: 'public', entries: [] };
    expect(() => assertWorkflowOperation(document, 'manage', 'owner')).not.toThrow();
    expect(() => assertWorkflowOperation(document, 'manage', 'other-user')).toThrow(
      WorkflowAccessDeniedError
    );
    expect(() => assertWorkflowOperation(document, 'manage', undefined)).toThrow(
      WorkflowAccessDeniedError
    );
  });

  it('does not allow owners to change managed workflow access', async () => {
    document.managed = true;
    await expect(
      service.update('id', 'default', { access_mode: 'public', entries: [] }, request)
    ).rejects.toBeInstanceOf(WorkflowAccessDeniedError);
  });

  it('uses the current document owner inside the conditional write', async () => {
    document.owner_id = 'different-owner';
    await expect(
      service.update('id', 'default', { access_mode: 'public', entries: [] }, request)
    ).rejects.toBeInstanceOf(WorkflowNotFoundError);
  });

  describe('hidden workflows', () => {
    it.each(['read', 'edit', 'execute', 'manage'] as const)(
      'answers a non-member %s like an unknown workflow',
      async (operation) => {
        core.userProfile.getCurrentProfileId.mockResolvedValue('outsider');
        await expect(
          service.assertAccess({ ...document, id: 'id' }, operation, request)
        ).rejects.toThrow(new WorkflowNotFoundError('id'));
      }
    );

    it.each(['edit', 'execute', 'manage'] as const)(
      'keeps denying a viewer %s access with a forbidden error',
      async (operation) => {
        document.access_control = {
          access_mode: 'private',
          entries: [{ type: 'user', id: 'viewer', role: 'viewer', added_at: '2026-09-10' }],
        };
        core.userProfile.getCurrentProfileId.mockResolvedValue('viewer');
        await expect(
          service.assertAccess({ ...document, id: 'id' }, operation, request)
        ).rejects.toBeInstanceOf(WorkflowAccessDeniedError);
      }
    );

    it('answers a non-member access update like an unknown workflow', async () => {
      core.userProfile.getCurrentProfileId.mockResolvedValue('outsider');
      await expect(
        service.update('id', 'default', { access_mode: 'public', entries: [] }, request)
      ).rejects.toThrow(new WorkflowNotFoundError('id'));
      expect(crud.writeWorkflowDocumentWithOcc).not.toHaveBeenCalled();
    });
  });

  it('does not use a missing profile as system access', () => {
    expect(() => assertWorkflowOperation(document, 'edit', undefined)).toThrow(
      WorkflowAccessDeniedError
    );
  });

  it('closes the search snapshot if execution filtering fails', async () => {
    const client = core.elasticsearch.client.asInternalUser;
    jest
      .mocked(client.openPointInTime)
      .mockResolvedValue({ id: 'pit', _shards: { total: 1, successful: 1, failed: 0 } });
    jest.mocked(client.search).mockRejectedValue(new Error('Search failed'));
    await expect(service.executionFilter('default', request)).rejects.toThrow('Search failed');
    expect(client.closePointInTime).toHaveBeenCalledWith({ id: 'pit' });
  });

  it('shares one execution filter and profile lookup within a request and space', async () => {
    const client = core.elasticsearch.client.asInternalUser;
    jest.mocked(client.openPointInTime).mockResolvedValue({
      id: 'pit',
      _shards: { total: 1, successful: 1, failed: 0 },
    });
    jest.mocked(client.search).mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: [
          {
            _index: 'workflows',
            _id: 'hidden-workflow',
            _source: { ...document, owner_id: 'other' },
          },
        ],
      },
    });

    const [first, second] = await Promise.all([
      service.executionFilter('default', request),
      service.executionFilter('default', request),
    ]);
    await service.permissions(document, request);

    expect(first).toEqual({ bool: { must_not: [{ terms: { workflowId: ['hidden-workflow'] } }] } });
    expect(second).toBe(first);
    expect(client.openPointInTime).toHaveBeenCalledTimes(1);
    expect(client.search).toHaveBeenCalledTimes(1);
    expect(core.userProfile.getCurrentProfileId).toHaveBeenCalledTimes(1);

    await service.executionFilter('another-space', request);
    await service.executionFilter('default', httpServerMock.createKibanaRequest());
    expect(client.search).toHaveBeenCalledTimes(3);
    expect(core.userProfile.getCurrentProfileId).toHaveBeenCalledTimes(2);
  });

  it.each([
    { workflowSpaceId: 'default', deletedAt: null },
    { workflowSpaceId: '*', deletedAt: null },
    { workflowSpaceId: '*', deletedAt: '2026-09-27T00:00:00.000Z' },
  ])(
    'filters execution access for space=$workflowSpaceId, deleted=$deletedAt',
    async ({ workflowSpaceId, deletedAt }) => {
      const client = core.elasticsearch.client.asInternalUser;
      jest.mocked(client.openPointInTime).mockResolvedValue({
        id: 'pit',
        _shards: { total: 1, successful: 1, failed: 0 },
      });
      const grant = { type: 'user', id: 'owner', role: 'viewer', added_at: '2026-09-22' };
      jest.mocked(client.search).mockResolvedValue({
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, failed: 0 },
        hits: {
          hits: [
            { _index: 'workflows', _id: 'legacy', _source: {} },
            {
              _index: 'workflows',
              _id: 'public',
              _source: { access_control: { access_mode: 'public', entries: [] } },
            },
            { _index: 'workflows', _id: 'owned', _source: document },
            {
              _index: 'workflows',
              _id: 'shared',
              _source: { access_control: { access_mode: 'private', entries: [grant] } },
            },
            {
              _index: 'workflows',
              _id: 'hidden',
              _source: { ...document, owner_id: 'another-owner' },
            },
          ].map((hit) => ({
            ...hit,
            _source: { ...hit._source, spaceId: workflowSpaceId, deleted_at: deletedAt },
          })),
        },
      });

      await expect(service.executionFilter('default', request)).resolves.toEqual({
        bool: { must_not: [{ terms: { workflowId: ['hidden'] } }] },
      });
      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({
          _source: ['owner_id', 'access_control', 'managed'],
          query: { terms: { spaceId: ['default', '*'] } },
        })
      );
    }
  );

  describe('readableWorkflowIds', () => {
    const searchResponse = (hits: Array<{ id: string; source: object }>) => ({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: {
        hits: hits.map(({ id, source }) => ({ _index: 'workflows', _id: id, _source: source })),
      },
    });

    beforeEach(() => {
      jest.mocked(core.elasticsearch.client.asInternalUser.openPointInTime).mockResolvedValue({
        id: 'pit',
        _shards: { total: 1, successful: 1, failed: 0 },
      });
    });

    const includeManaged = { includeManaged: true };

    it('lists the readable workflows and the unsaved-run ids when some are hidden', async () => {
      jest.mocked(core.elasticsearch.client.asInternalUser.search).mockResolvedValue(
        searchResponse([
          { id: 'legacy', source: {} },
          { id: 'public', source: { access_control: { access_mode: 'public', entries: [] } } },
          { id: 'hidden', source: { ...document, owner_id: 'another-owner' } },
        ])
      );

      await expect(
        service.readableWorkflowIds('default', request, includeManaged)
      ).resolves.toEqual(['legacy', 'public', EPHEMERAL_WORKFLOW_ID, INTERNAL_TEST_WORKFLOW_ID]);
    });

    it.each([
      { includeManaged: false, expected: ['legacy'] },
      { includeManaged: true, expected: ['legacy', 'managed'] },
    ])(
      'lists managed workflows only with managed access: includeManaged=$includeManaged',
      async ({ includeManaged: allowed, expected }) => {
        jest.mocked(core.elasticsearch.client.asInternalUser.search).mockResolvedValue(
          searchResponse([
            { id: 'legacy', source: {} },
            { id: 'managed', source: { managed: true } },
            { id: 'hidden', source: { ...document, owner_id: 'another-owner' } },
          ])
        );

        await expect(
          service.readableWorkflowIds('default', request, { includeManaged: allowed })
        ).resolves.toEqual([...expected, EPHEMERAL_WORKFLOW_ID, INTERNAL_TEST_WORKFLOW_ID]);
      }
    );

    it('does not scope when no workflow is hidden', async () => {
      jest
        .mocked(core.elasticsearch.client.asInternalUser.search)
        .mockResolvedValue(searchResponse([{ id: 'legacy', source: {} }]));

      await expect(
        service.readableWorkflowIds('default', request, includeManaged)
      ).resolves.toBeUndefined();
    });

    it('does not scope an administrator', async () => {
      jest
        .spyOn(core.security.authc, 'getCurrentUser')
        .mockReturnValue(securityServiceMock.createMockAuthenticatedUser({ roles: ['superuser'] }));

      await expect(
        service.readableWorkflowIds('default', request, includeManaged)
      ).resolves.toBeUndefined();
      expect(core.elasticsearch.client.asInternalUser.openPointInTime).not.toHaveBeenCalled();
    });

    it('does not scope without a workflows index', async () => {
      jest.mocked(core.elasticsearch.client.asInternalUser.openPointInTime).mockRejectedValue(
        new errors.ResponseError({
          statusCode: 404,
          body: { error: { type: 'index_not_found_exception' } },
          headers: {},
          warnings: [],
          meta: {} as any,
        })
      );

      await expect(
        service.readableWorkflowIds('default', request, includeManaged)
      ).resolves.toBeUndefined();
    });

    it('fails past the readable workflow limit instead of dropping the scope', async () => {
      const readable = Array.from({ length: 10001 }, (_, index) => ({
        id: `workflow-${index}`,
        source: {},
      }));
      const hidden = { id: 'hidden', source: { ...document, owner_id: 'another-owner' } };
      jest
        .mocked(core.elasticsearch.client.asInternalUser.search)
        .mockImplementation(async (searchRequest) => {
          const offset = searchRequest?.search_after ? Number(searchRequest.search_after[0]) : 0;
          const hits = [...readable, hidden].slice(offset, offset + 1000);
          const response = searchResponse(hits);
          response.hits.hits.forEach((hit, index) => {
            Object.assign(hit, { sort: [offset + index + 1] });
          });
          return response;
        });

      await expect(service.readableWorkflowIds('default', request, includeManaged)).rejects.toThrow(
        'Too many readable workflows to scope the execution filters.'
      );
    });
  });

  it.each([
    { timedOut: true, failedShards: 0 },
    { timedOut: false, failedShards: 1 },
  ])(
    'rejects incomplete execution access results: timeout=$timedOut, failed shards=$failedShards',
    async ({ timedOut, failedShards }) => {
      const client = core.elasticsearch.client.asInternalUser;
      jest.mocked(client.openPointInTime).mockResolvedValue({
        id: 'pit',
        _shards: { total: 1, successful: 1, failed: 0 },
      });
      jest.mocked(client.search).mockResolvedValue({
        pit_id: 'new-pit',
        took: 1,
        timed_out: timedOut,
        _shards: { total: 1, successful: 1 - failedShards, failed: failedShards },
        hits: { hits: [] },
      });

      await expect(service.executionFilter('default', request)).rejects.toThrow(
        'Could not determine workflow execution access from incomplete results.'
      );
      expect(client.openPointInTime).toHaveBeenCalledWith(
        expect.objectContaining({ allow_partial_search_results: false })
      );
      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({ allow_partial_search_results: false })
      );
      expect(client.closePointInTime).toHaveBeenCalledWith({ id: 'new-pit' });
    }
  );
});
