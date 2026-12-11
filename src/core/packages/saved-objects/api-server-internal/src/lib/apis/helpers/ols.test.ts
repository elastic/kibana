/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { FIXTURE_POLICY } from '@kbn/ols/src/__fixtures__';
import { typeRegistryMock } from '@kbn/core-saved-objects-base-server-mocks';
import type { ISavedObjectsOlsExtension } from '@kbn/core-saved-objects-server';
import { savedObjectsExtensionsMock } from '../../../mocks/saved_objects_extensions.mock';
import { OlsHelper } from './ols';
import { RepositoryAuditScope } from './audit_scope';

const ACL_TYPE = 'aclType';
const OTHER_TYPE = 'otherType';

describe('OlsHelper', () => {
  let olsExtension: jest.Mocked<ISavedObjectsOlsExtension>;
  let helper: OlsHelper;

  beforeEach(() => {
    const registry = typeRegistryMock.create();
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
      const registry = typeRegistryMock.create();
      registry.getAccessPolicy.mockReturnValue(FIXTURE_POLICY);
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
          [{ type: ACL_TYPE, id: 'a' }],
          new RepositoryAuditScope()
        )
      ).rejects.toMatchObject({
        message: expect.stringContaining(`No object-level security decision for ${ACL_TYPE}:a`),
        output: { statusCode: 500 },
      });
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
});
