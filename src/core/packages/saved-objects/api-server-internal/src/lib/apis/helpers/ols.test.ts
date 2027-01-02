/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { normalizeAclSource, type Acl, type AclChange, type InitialAccess } from '@kbn/ols';
import { FIXTURE_POLICY } from '@kbn/ols/src/__fixtures__';
import { encodeHitVersion } from '@kbn/core-saved-objects-base-server-internal';
import { typeRegistryMock } from '@kbn/core-saved-objects-base-server-mocks';
import type { ISavedObjectsOlsExtension } from '@kbn/core-saved-objects-server';
import { savedObjectsExtensionsMock } from '../../../mocks/saved_objects_extensions.mock';
import { OlsHelper } from './ols';
import { RepositoryAuditScope } from './audit_scope';

const ACL_TYPE = 'aclType';
const OTHER_TYPE = 'otherType';

describe('OlsHelper', () => {
  let registry: ReturnType<typeof typeRegistryMock.create>;
  let olsExtension: jest.Mocked<ISavedObjectsOlsExtension>;
  let helper: OlsHelper;

  beforeEach(() => {
    registry = typeRegistryMock.create();
    registry.getAccessPolicy.mockImplementation((type) =>
      type === ACL_TYPE ? FIXTURE_POLICY : undefined
    );
    registry.getNameAttribute.mockReturnValue('name');
    olsExtension = savedObjectsExtensionsMock.createOlsExtension();
    helper = new OlsHelper({ registry, olsExtension });
  });

  describe('#isEnforced', () => {
    it('enforces a type with an access policy while the extension is enabled', () => {
      expect(helper.isEnforced(ACL_TYPE)).toBe(true);
      expect(helper.isEnforced(OTHER_TYPE)).toBe(false);
    });

    it('enforces nothing while the extension is disabled', () => {
      Object.assign(olsExtension, { enabled: false });
      expect(helper.isEnforced(ACL_TYPE)).toBe(false);
    });

    it('enforces nothing without an extension, as for a system path', () => {
      expect(new OlsHelper({ registry }).isEnforced(ACL_TYPE)).toBe(false);
    });
  });

  describe('#rejectUnsupported', () => {
    it('names the first enforced type', () => {
      expect(() => helper.rejectUnsupported([OTHER_TYPE, ACL_TYPE], 'search')).toThrow(
        `search is not supported for type ${ACL_TYPE}, which has an access policy`
      );
      expect(() => helper.rejectUnsupported([OTHER_TYPE], 'search')).not.toThrow();
    });
  });

  describe('#authorize', () => {
    it('decides only enforced objects, reading the ACL, name, and spaces from the source', async () => {
      olsExtension.authorizeObjects.mockResolvedValue(
        new Map([[`${ACL_TYPE}:a`, { status: 'not_found' as const }]])
      );
      const scope = new RepositoryAuditScope();
      const commit = jest.fn();
      scope.defer(commit);

      const decisions = await helper.authorize(
        'view',
        'space-a',
        [
          {
            type: ACL_TYPE,
            id: 'a',
            source: {
              type: ACL_TYPE,
              namespaces: ['space-a'],
              [ACL_TYPE]: { name: 'Object A' },
              'acl.owner.type': 'user',
              'acl.owner.id': 'u_owner',
            },
          },
          { type: OTHER_TYPE, id: 'b' },
        ],
        scope
      );

      expect(olsExtension.authorizeObjects).toHaveBeenCalledWith({
        operation: 'view',
        namespace: 'space-a',
        objects: [
          {
            type: ACL_TYPE,
            id: 'a',
            name: 'Object A',
            namespaces: ['space-a'],
            acl: expect.objectContaining({ owner: { type: ['user'], id: ['u_owner'] } }),
          },
        ],
        auditScope: scope,
      });
      expect(decisions.get(`${ACL_TYPE}:a`)).toEqual({ status: 'not_found' });
      scope.commit();
      expect(commit.mock.calls[0][0].olsDenied).toEqual(decisions);
    });

    it('makes no call when no object is enforced', async () => {
      await expect(
        helper.authorize(
          'view',
          undefined,
          [{ type: OTHER_TYPE, id: 'b' }],
          new RepositoryAuditScope()
        )
      ).resolves.toEqual(new Map());
      expect(olsExtension.authorizeObjects).not.toHaveBeenCalled();
    });

    it('fails when the provider leaves an enforced object undecided', async () => {
      olsExtension.authorizeObjects.mockResolvedValue(new Map());

      await expect(
        helper.authorize(
          'view',
          undefined,
          [{ type: ACL_TYPE, id: 'a', source: { type: ACL_TYPE, namespaces: ['default'] } }],
          new RepositoryAuditScope()
        )
      ).rejects.toMatchObject({
        message: expect.stringContaining(`No object-level security decision for ${ACL_TYPE}:a`),
        output: { statusCode: 500 },
      });
    });

    it('fails, rather than deciding it without an ACL, when an enforced object has no document', async () => {
      await expect(
        helper.authorize(
          'edit',
          undefined,
          [
            { type: ACL_TYPE, id: 'a' },
            { type: OTHER_TYPE, id: 'b' },
          ],
          new RepositoryAuditScope()
        )
      ).rejects.toMatchObject({
        message: expect.stringContaining(`No stored document for ${ACL_TYPE}:a`),
        output: { statusCode: 500 },
      });
      expect(olsExtension.authorizeObjects).not.toHaveBeenCalled();
    });
  });

  describe('#getError', () => {
    const decisions = new Map([
      [`${ACL_TYPE}:hidden`, { status: 'not_found' as const }],
      [`${ACL_TYPE}:readonly`, { status: 'forbidden' as const, operation: 'edit' }],
      [`${ACL_TYPE}:allowed`, { status: 'allowed' as const }],
    ]);

    it('reports a hidden object as missing and a visible one as forbidden', () => {
      expect(helper.getError(decisions, { type: ACL_TYPE, id: 'hidden' })).toMatchObject({
        output: { statusCode: 404 },
      });
      expect(helper.getError(decisions, { type: ACL_TYPE, id: 'readonly' })).toMatchObject({
        message: `Unable to edit ${ACL_TYPE}: missing "edit" access`,
        output: { statusCode: 403 },
      });
      expect(helper.getError(decisions, { type: ACL_TYPE, id: 'allowed' })).toBeUndefined();
      expect(helper.getError(decisions, { type: OTHER_TYPE, id: 'any' })).toBeUndefined();
    });
  });

  describe('#getReadFilters', () => {
    it('asks only for enforced types', async () => {
      const filter = { term: { 'acl.general.access': 'view' } };
      olsExtension.getReadFilters.mockResolvedValue(new Map([[ACL_TYPE, filter]]));

      const filters = await helper.getReadFilters(
        new Map([
          [ACL_TYPE, ['default']],
          [OTHER_TYPE, ['default']],
        ])
      );

      expect(olsExtension.getReadFilters).toHaveBeenCalledWith({
        namespacesByType: new Map([[ACL_TYPE, ['default']]]),
      });
      expect(filters).toEqual(new Map([[ACL_TYPE, filter]]));
    });

    it('fails when the provider returns no filter for an enforced type', async () => {
      olsExtension.getReadFilters.mockResolvedValue(new Map());

      await expect(helper.getReadFilters(new Map([[ACL_TYPE, ['default']]]))).rejects.toMatchObject(
        {
          message: expect.stringContaining(
            `No object-level security read filter for type ${ACL_TYPE}`
          ),
          output: { statusCode: 500 },
        }
      );
    });
  });

  describe('#ensureAclSupported', () => {
    it('accepts a type with an access policy on a repository with the extension', () => {
      expect(() => helper.ensureAclSupported(ACL_TYPE)).not.toThrow();
    });

    it('refuses a type with an access policy while the extension is disabled', () => {
      Object.assign(olsExtension, { enabled: false });
      expect(() => helper.ensureAclSupported(ACL_TYPE)).toThrow(
        'Object-level security (OLS) is disabled'
      );
    });

    it('refuses a type without an access policy, and a repository without the extension', () => {
      expect(() => helper.ensureAclSupported(OTHER_TYPE)).toThrow(
        `Type ${OTHER_TYPE} does not support object-level security (OLS)`
      );
      expect(() => new OlsHelper({ registry }).ensureAclSupported(ACL_TYPE)).toThrow(
        'Object-level security (OLS) is unavailable for this repository'
      );
    });
  });

  describe('#authorizeChange', () => {
    const change: AclChange = { kind: 'replace', general: { access: 'none' }, entries: [] };
    const current = { version: 1, owner: { type: 'user', id: 'u_1' }, general: { access: 'use' } };
    const next = { version: 1, owner: { type: 'user', id: 'u_1' }, general: { access: 'none' } };
    const source = { type: ACL_TYPE, [ACL_TYPE]: { name: 'A' }, acl: current };

    it('passes the current ACL and the name from the source, and returns the stored shape', async () => {
      const commitAudit = jest.fn();
      olsExtension.authorizeAclChange.mockResolvedValue({
        next: next as Acl,
        warnings: [],
        commitAudit,
      });

      const result = await helper.authorizeChange(
        'space',
        { type: ACL_TYPE, id: 'a', source },
        change
      );

      expect(olsExtension.authorizeAclChange).toHaveBeenCalledWith({
        type: ACL_TYPE,
        id: 'a',
        namespace: 'space',
        name: 'A',
        current: normalizeAclSource({ acl: current }),
        change,
      });
      // In the shape that a read returns, so that every ACL in the repository has one shape.
      expect(result).toEqual({
        next: normalizeAclSource({ acl: next }),
        warnings: [],
        commitAudit,
      });
      // The caller writes the audit events, once the change is stored.
      expect(commitAudit).not.toHaveBeenCalled();
    });

    it('refuses the change while the extension is disabled, without asking it', async () => {
      Object.assign(olsExtension, { enabled: false });

      await expect(
        helper.authorizeChange(undefined, { type: ACL_TYPE, id: 'a', source }, change)
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(olsExtension.authorizeAclChange).not.toHaveBeenCalled();
    });

    it('refuses a type without an access policy, and a repository without the extension', async () => {
      await expect(
        helper.authorizeChange(undefined, { type: OTHER_TYPE, id: 'b', source }, change)
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      await expect(
        new OlsHelper({ registry }).authorizeChange(
          undefined,
          { type: ACL_TYPE, id: 'a', source },
          change
        )
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(olsExtension.authorizeAclChange).not.toHaveBeenCalled();
    });

    it('fails, rather than changing it as an object without an ACL, when the object has no document', async () => {
      await expect(
        helper.authorizeChange(undefined, { type: ACL_TYPE, id: 'a' }, change)
      ).rejects.toMatchObject({
        message: expect.stringContaining(`No stored document for ${ACL_TYPE}:a`),
        output: { statusCode: 500 },
      });
      expect(olsExtension.authorizeAclChange).not.toHaveBeenCalled();
    });

    it('fails, rather than erasing the ACL, when the extension returns none to store', async () => {
      olsExtension.authorizeAclChange.mockResolvedValue({
        // @ts-expect-error a provider bug
        next: undefined,
        warnings: [],
        commitAudit: jest.fn(),
      });

      await expect(
        helper.authorizeChange(undefined, { type: ACL_TYPE, id: 'a', source }, change)
      ).rejects.toMatchObject({
        message: expect.stringContaining(`No ACL to store for the access change of ${ACL_TYPE}:a`),
        output: { statusCode: 500 },
      });
    });
  });

  describe('#getInitialAcl', () => {
    it('asks the extension only for a type with an access policy, and stores its ACL', async () => {
      const acl = { version: 1, owner: { type: 'user', id: 'u_1' }, general: { access: 'none' } };
      olsExtension.getInitialAcl.mockResolvedValue(acl as Acl);

      // In the shape that a read returns, so that every ACL in the repository has one shape.
      await expect(helper.getInitialAcl(ACL_TYPE, 'id', 'space')).resolves.toEqual(
        normalizeAclSource({ acl })
      );
      await expect(helper.getInitialAcl(OTHER_TYPE, 'id', 'space')).resolves.toBeUndefined();
      expect(olsExtension.getInitialAcl).toHaveBeenCalledTimes(1);
      expect(olsExtension.getInitialAcl).toHaveBeenCalledWith({
        type: ACL_TYPE,
        id: 'id',
        namespace: 'space',
      });
    });

    it('asks a disabled extension too, which decides to store no ACL', async () => {
      Object.assign(olsExtension, { enabled: false });
      await helper.getInitialAcl(ACL_TYPE, 'id', undefined);
      expect(olsExtension.getInitialAcl).toHaveBeenCalledTimes(1);
    });

    it('refuses requested access while the extension is disabled, without asking it', async () => {
      Object.assign(olsExtension, { enabled: false });
      const requested: InitialAccess = { general: { access: 'none' } };

      await expect(
        helper.getInitialAcl(ACL_TYPE, 'id', undefined, requested)
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(olsExtension.getInitialAcl).not.toHaveBeenCalled();
    });

    it('passes the requested access to the extension', async () => {
      const requested: InitialAccess = { general: { access: 'none' } };
      await helper.getInitialAcl(ACL_TYPE, 'id', 'space', requested);
      expect(olsExtension.getInitialAcl).toHaveBeenCalledWith({
        type: ACL_TYPE,
        id: 'id',
        namespace: 'space',
        requested,
      });
    });

    it('refuses requested access that would be lost, rather than creating the object without it', async () => {
      const requested: InitialAccess = { general: { access: 'none' } };
      await expect(
        helper.getInitialAcl(OTHER_TYPE, 'id', undefined, requested)
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      await expect(
        new OlsHelper({ registry }).getInitialAcl(ACL_TYPE, 'id', undefined, requested)
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(olsExtension.getInitialAcl).not.toHaveBeenCalled();
    });
  });

  describe('#getWriteVersion', () => {
    const document = { _seq_no: 5, _primary_term: 2, _source: { type: ACL_TYPE } };
    const documentWithAcl = {
      ...document,
      _source: { type: OTHER_TYPE, acl: { version: 1, owner: { type: 'user', id: 'u_1' } } },
    };
    const bound = {
      versionProperties: { if_seq_no: 5, if_primary_term: 2 },
      isBound: true,
      createOnly: false,
    };

    it('binds an enforced write to the document it read', () => {
      expect(
        helper.getWriteVersion({
          type: ACL_TYPE,
          id: 'id',
          document,
          version: undefined,
          keepsAcl: false,
        })
      ).toEqual(bound);
    });

    it('binds a write that keeps a stored ACL, whatever the type and the extension', () => {
      Object.assign(olsExtension, { enabled: false });
      expect(
        helper.getWriteVersion({
          type: OTHER_TYPE,
          id: 'id',
          document: documentWithAcl,
          version: undefined,
          keepsAcl: true,
        })
      ).toEqual(bound);
    });

    it('binds a write that keeps a document of a type with an access policy, without OLS', () => {
      // The document has no ACL yet. Unbound, the write would erase an ACL set in between.
      const params = { type: ACL_TYPE, id: 'id', document, version: undefined, keepsAcl: true };
      Object.assign(olsExtension, { enabled: false });
      expect(helper.getWriteVersion(params)).toEqual(bound);
      expect(new OlsHelper({ registry }).getWriteVersion(params)).toEqual(bound);
    });

    it('leaves a delete without OLS bound to the caller version, as before', () => {
      Object.assign(olsExtension, { enabled: false });
      expect(
        helper.getWriteVersion({
          type: ACL_TYPE,
          id: 'id',
          document,
          version: undefined,
          keepsAcl: false,
        })
      ).toEqual({ versionProperties: {}, isBound: false, createOnly: false });
    });

    it('leaves other writes bound to the caller version, as before', () => {
      const version = encodeHitVersion({ _seq_no: 1, _primary_term: 1 });
      expect(
        helper.getWriteVersion({
          type: OTHER_TYPE,
          id: 'id',
          document: documentWithAcl,
          version,
          keepsAcl: false,
        })
      ).toEqual({
        versionProperties: { if_seq_no: 1, if_primary_term: 1 },
        isBound: false,
        createOnly: false,
      });
      expect(
        helper.getWriteVersion({
          type: OTHER_TYPE,
          id: 'id',
          document: undefined,
          version: undefined,
          keepsAcl: true,
        })
      ).toEqual({ versionProperties: {}, isBound: false, createOnly: false });
    });

    it('creates an object of a type with an access policy when no document was found', () => {
      const params = { type: ACL_TYPE, id: 'id', document: undefined, keepsAcl: true };
      const createOnly = { versionProperties: {}, isBound: false, createOnly: true };
      expect(helper.getWriteVersion({ ...params, version: undefined })).toEqual(createOnly);
      expect(
        new OlsHelper({ registry }).getWriteVersion({ ...params, version: undefined })
      ).toEqual(createOnly);

      // Without OLS, a caller's version keeps today's behavior: Elasticsearch refuses a version on
      // a create, and a version of a missing document conflicts.
      Object.assign(olsExtension, { enabled: false });
      const version = encodeHitVersion({ _seq_no: 1, _primary_term: 1 });
      expect(helper.getWriteVersion({ ...params, version })).toEqual({
        versionProperties: { if_seq_no: 1, if_primary_term: 1 },
        isBound: false,
        createOnly: false,
      });
    });

    it("accepts the caller's version of the document it read, and refuses another", () => {
      const params = { type: ACL_TYPE, id: 'id', document, keepsAcl: true };
      expect(helper.getWriteVersion({ ...params, version: encodeHitVersion(document) })).toEqual(
        bound
      );

      const version = encodeHitVersion({ _seq_no: 4, _primary_term: 2 });
      expect(() => helper.getWriteVersion({ ...params, version })).toThrow(
        expect.objectContaining({
          output: expect.objectContaining({
            statusCode: 409,
            payload: expect.objectContaining({ metadata: { isStale: true } }),
          }),
        })
      );
    });

    it("refuses a caller's version when OLS enforces the type and no document was found", () => {
      const version = encodeHitVersion({ _seq_no: 1, _primary_term: 1 });
      const params = { id: 'id', document: undefined, version, keepsAcl: true };
      expect(() => helper.getWriteVersion({ ...params, type: ACL_TYPE })).toThrow(
        expect.objectContaining({
          output: expect.objectContaining({
            statusCode: 409,
            payload: expect.objectContaining({ metadata: { isStale: true } }),
          }),
        })
      );
      expect(helper.getWriteVersion({ ...params, type: OTHER_TYPE })).toEqual({
        versionProperties: { if_seq_no: 1, if_primary_term: 1 },
        isBound: false,
        createOnly: false,
      });
    });

    it('fails, rather than writing unbound, when the document has no sequence number', () => {
      expect(() =>
        helper.getWriteVersion({
          type: ACL_TYPE,
          id: 'id',
          document: { _source: { type: ACL_TYPE } },
          version: undefined,
          keepsAcl: true,
        })
      ).toThrow(expect.objectContaining({ output: expect.objectContaining({ statusCode: 500 }) }));
    });
  });
});
