/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { Acl, AclChange } from '@kbn/ols';
import { AclChangeError } from '@kbn/ols';
import type { AuditEvent } from '@kbn/security-plugin-types-server';

import { SavedObjectsOlsExtension } from './saved_objects_ols_extension';
import { auditLoggerMock } from '../audit/mocks';
import { olsAuditEvent } from '../authorization/ols/audit';
import { scopedOlsServiceMock } from '../authorization/ols/scoped_ols_service.mock';

const ACL: Acl = {
  version: 1,
  owner: { type: 'user', id: 'u_owner' },
  general: { access: 'none' },
  entries: [],
};

describe('SavedObjectsOlsExtension', () => {
  let olsService: ReturnType<typeof scopedOlsServiceMock.create>;
  let auditLogger: ReturnType<typeof auditLoggerMock.create>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let extension: SavedObjectsOlsExtension;
  const auditScope = { defer: jest.fn() };

  beforeEach(() => {
    olsService = scopedOlsServiceMock.create();
    auditLogger = auditLoggerMock.create();
    logger = loggingSystemMock.createLogger();
    extension = new SavedObjectsOlsExtension(olsService, auditLogger, logger);
  });

  it('reports whether the service enforces OLS', () => {
    expect(extension.enabled).toBe(true);
    olsService.isEnabled.mockReturnValue(false);
    expect(extension.enabled).toBe(false);
  });

  describe('#getReadFilters', () => {
    it('asks the service once per type, and leaves out a type it does not filter', async () => {
      const filter = { term: { type: 'widget' } };
      olsService.getReadFilter.mockImplementation(async ({ type }) =>
        type === 'widget' ? filter : undefined
      );

      const filters = await extension.getReadFilters({
        namespacesByType: new Map([
          ['widget', ['default', 'other']],
          ['gadget', ['*']],
        ]),
      });

      expect(olsService.getReadFilter.mock.calls).toEqual([
        [{ type: 'widget', spaceIds: ['default', 'other'] }],
        [{ type: 'gadget', spaceIds: ['*'] }],
      ]);
      expect(filters).toEqual(new Map([['widget', filter]]));
    });
  });

  describe('#authorizeObjects', () => {
    it('decides each type once, in the space of the call, and keys decisions by type and ID', async () => {
      olsService.authorizeObjectAccess.mockImplementation(
        async ({ type, objects }) =>
          new Map(
            objects.map(({ id }) => [
              id,
              type === 'widget' ? { status: 'allowed' as const } : { status: 'not_found' as const },
            ])
          )
      );
      const objects = [
        { type: 'widget', id: '1' },
        { type: 'gadget', id: '2' },
        { type: 'widget', id: '3' },
      ];

      const decisions = await extension.authorizeObjects({
        operation: 'edit',
        namespace: 'space-a',
        objects,
        auditScope,
      });

      expect(olsService.authorizeObjectAccess.mock.calls).toEqual([
        [
          {
            type: 'widget',
            spaceId: 'space-a',
            operation: 'edit',
            objects: [objects[0], objects[2]],
          },
          { auditScope },
        ],
        [
          { type: 'gadget', spaceId: 'space-a', operation: 'edit', objects: [objects[1]] },
          { auditScope },
        ],
      ]);
      expect(decisions).toEqual(
        new Map([
          ['widget:1', { status: 'allowed' }],
          ['widget:3', { status: 'allowed' }],
          ['gadget:2', { status: 'not_found' }],
        ])
      );
    });

    it('decides in the default space for the default namespace', async () => {
      olsService.authorizeObjectAccess.mockResolvedValue(new Map());

      await extension.authorizeObjects({
        operation: 'view',
        namespace: undefined,
        objects: [{ type: 'widget', id: '1' }],
        auditScope,
      });

      expect(olsService.authorizeObjectAccess).toHaveBeenCalledWith(
        expect.objectContaining({ spaceId: 'default' }),
        { auditScope }
      );
    });
  });

  describe('#getInitialAcl', () => {
    it('prepares the ACL in the space of the object', async () => {
      olsService.prepareInitialAcl.mockResolvedValue(ACL);

      await expect(
        extension.getInitialAcl({ type: 'widget', id: '1', namespace: 'space-a' })
      ).resolves.toBe(ACL);
      expect(olsService.prepareInitialAcl).toHaveBeenCalledWith({
        type: 'widget',
        id: '1',
        spaceId: 'space-a',
        requested: undefined,
      });
    });

    it('turns a refused request into a bad request, and rethrows anything else', async () => {
      olsService.prepareInitialAcl.mockRejectedValueOnce(
        new AclChangeError('bad_request', 'Access cannot be set')
      );
      const refused = await extension
        .getInitialAcl({ type: 'widget', id: '1', namespace: undefined })
        .catch((e) => e);
      expect(SavedObjectsErrorHelpers.isBadRequestError(refused)).toBe(true);

      const failure = new Error('lookup failed');
      olsService.prepareInitialAcl.mockRejectedValueOnce(failure);
      await expect(
        extension.getInitialAcl({ type: 'widget', id: '1', namespace: undefined })
      ).rejects.toBe(failure);
    });
  });

  describe('#authorizeAclChange', () => {
    const change: AclChange = { kind: 'replace', general: { access: 'none' }, entries: [] };
    const event = { message: 'changed' } as AuditEvent;

    it('logs the events of an allowed change only when Core commits them', async () => {
      olsService.authorizeChange.mockResolvedValue({
        next: ACL,
        warnings: [],
        auditEvents: [event],
      });

      const { next, warnings, commitAudit } = await extension.authorizeAclChange({
        type: 'widget',
        id: '1',
        namespace: 'space-a',
        name: 'Widget one',
        current: undefined,
        change,
      });

      // The name goes on the change's audit events.
      expect(olsService.authorizeChange).toHaveBeenCalledWith({
        type: 'widget',
        id: '1',
        name: 'Widget one',
        spaceId: 'space-a',
        acl: undefined,
        change,
      });
      expect({ next, warnings }).toEqual({ next: ACL, warnings: [] });
      expect(auditLogger.log).not.toHaveBeenCalled();
      commitAudit();
      expect(auditLogger.log).toHaveBeenCalledWith(event);
    });

    it('logs the change with an unknown outcome when Core cannot tell if it is stored', async () => {
      const update = olsAuditEvent({
        action: 'ols_update',
        type: 'widget',
        id: '1',
        spaceId: 'default',
        operation: 'manage_access',
      });
      const override = olsAuditEvent({
        action: 'ols_admin_override',
        type: 'widget',
        id: '1',
        spaceId: 'default',
        operation: 'manage_access',
      });
      olsService.authorizeChange.mockResolvedValue({
        next: ACL,
        warnings: [],
        auditEvents: [update, override],
      });

      const { commitAudit } = await extension.authorizeAclChange({
        type: 'widget',
        id: '1',
        current: undefined,
        change,
      });
      commitAudit('unknown');

      expect(
        auditLogger.log.mock.calls.map(([logged]) => [
          logged?.event?.action,
          logged?.event?.outcome,
        ])
      ).toEqual([
        ['ols_update', 'unknown'],
        // Recovery authorized the change, so the override is a decision that did happen.
        ['ols_admin_override', 'success'],
      ]);
      expect(auditLogger.log.mock.calls[0][0]?.message).toMatch(/^User is changing access to /);
    });

    // The change is stored when Core commits, so the request must not fail.
    it('logs, rather than throws, a failure to write the events of a stored change', async () => {
      olsService.authorizeChange.mockResolvedValue({
        next: ACL,
        warnings: [],
        auditEvents: [event],
      });
      auditLogger.log.mockImplementation(() => {
        throw new Error('audit log unavailable');
      });

      const { commitAudit } = await extension.authorizeAclChange({
        type: 'widget',
        id: '1',
        current: undefined,
        change,
      });

      expect(() => commitAudit()).not.toThrow();
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to write the audit events of an access change: audit log unavailable'
      );
    });

    it.each([
      ['not_found', 404],
      ['forbidden', 403],
      ['conflict', 409],
      ['bad_request', 400],
    ] as const)('turns a %s refusal into a %d error', async (code, statusCode) => {
      olsService.authorizeChange.mockRejectedValue(new AclChangeError(code, 'refused'));

      await expect(
        extension.authorizeAclChange({ type: 'widget', id: '1', current: undefined, change })
      ).rejects.toMatchObject({ output: { statusCode } });
    });
  });
});
