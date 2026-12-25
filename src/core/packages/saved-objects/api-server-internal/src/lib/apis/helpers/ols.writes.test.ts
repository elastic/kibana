/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// The write-side methods of the helper, which the PoC keeps until X9b and X10 extract them.

import { FIXTURE_POLICY } from '@kbn/ols/src/__fixtures__';
import { SavedObjectTypeRegistry } from '@kbn/core-saved-objects-base-server-internal';
import { getOlsObjectKey } from '@kbn/core-saved-objects-server';
import { savedObjectsExtensionsMock } from '../../../mocks/saved_objects_extensions.mock';
import { OlsHelper } from './ols';
import { RepositoryAuditScope } from './audit_scope';

const ACL_TYPE = 'acl-type';
const OTHER_TYPE = 'other-type';

const createRegistry = () => {
  const registry = new SavedObjectTypeRegistry();
  registry.registerType({
    name: ACL_TYPE,
    hidden: false,
    namespaceType: 'multiple-isolated',
    mappings: { properties: {} },
    accessPolicy: FIXTURE_POLICY,
  });
  registry.registerType({
    name: OTHER_TYPE,
    hidden: false,
    namespaceType: 'multiple-isolated',
    mappings: { properties: {} },
  });
  return registry;
};

const PRIVATE_SOURCE = {
  type: ACL_TYPE,
  acl: {
    version: 1,
    owner: { type: 'user', id: 'u_owner' },
    general: { access: 'none' },
    entries: [],
  },
};
describe('OlsHelper write methods (PoC)', () => {
  let registry: SavedObjectTypeRegistry;
  let olsExtension: ReturnType<typeof savedObjectsExtensionsMock.createOlsExtension>;
  let helper: OlsHelper;

  beforeEach(() => {
    registry = createRegistry();
    olsExtension = savedObjectsExtensionsMock.createOlsExtension();
    helper = new OlsHelper({ registry, olsExtension });
  });

  describe('#enforce', () => {
    it('throws the error of a denied object', async () => {
      olsExtension.authorizeObjects.mockResolvedValue(
        new Map([[getOlsObjectKey(ACL_TYPE, '1'), { status: 'not_found' }]])
      );
      await expect(
        helper.enforce(
          'view',
          undefined,
          { type: ACL_TYPE, id: '1', source: PRIVATE_SOURCE },
          new RepositoryAuditScope()
        )
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
    });

    it('does not throw for an allowed object', async () => {
      olsExtension.authorizeObjects.mockResolvedValue(
        new Map([[getOlsObjectKey(ACL_TYPE, '1'), { status: 'allowed' }]])
      );
      await expect(
        helper.enforce(
          'view',
          undefined,
          { type: ACL_TYPE, id: '1', source: PRIVATE_SOURCE },
          new RepositoryAuditScope()
        )
      ).resolves.toBeUndefined();
    });
  });

  describe('#getInitialAcl', () => {
    it('returns the extension result for an enforced type in the stored ACL shape', async () => {
      olsExtension.getInitialAcl.mockResolvedValue({
        version: 1,
        owner: { type: 'user', id: 'u_owner' },
        general: { access: 'none' },
        entries: [],
      });
      const requested = { general: { access: 'none' as const } };

      await expect(helper.getInitialAcl(ACL_TYPE, 'obj-1', 'space-a', requested)).resolves.toEqual({
        version: [1],
        owner: { type: ['user'], id: ['u_owner'] },
        general: { access: ['none'] },
        entries: [],
      });
      expect(olsExtension.getInitialAcl).toHaveBeenCalledWith({
        type: ACL_TYPE,
        id: 'obj-1',
        namespace: 'space-a',
        requested,
      });
    });

    it('rejects requested access for an unregistered type with a bad request', async () => {
      await expect(
        helper.getInitialAcl(OTHER_TYPE, 'obj-1', undefined, { general: { access: 'none' } })
      ).rejects.toMatchObject({
        message: expect.stringContaining(
          `Type ${OTHER_TYPE} does not support object-level security (OLS)`
        ),
        output: { statusCode: 400 },
      });
      await expect(
        new OlsHelper({ registry }).getInitialAcl(ACL_TYPE, 'obj-1', undefined, {
          general: { access: 'none' },
        })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(olsExtension.getInitialAcl).not.toHaveBeenCalled();
    });

    it('returns nothing for an unregistered type without requested access', async () => {
      await expect(helper.getInitialAcl(OTHER_TYPE, 'obj-1', undefined)).resolves.toBeUndefined();
      expect(olsExtension.getInitialAcl).not.toHaveBeenCalled();
    });
  });

  describe('#authorizeChange', () => {
    it('passes the normalized ACL to the extension', async () => {
      const result = {
        next: {
          version: 1 as const,
          owner: { type: 'user' as const, id: 'u_owner' },
          general: { access: 'edit' as const },
          entries: [],
        },
        warnings: [],
        commitAudit: jest.fn(),
      };
      olsExtension.authorizeAclChange.mockResolvedValue(result);
      const change = { kind: 'claim' as const };

      await expect(
        helper.authorizeChange(
          'space-a',
          { type: ACL_TYPE, id: '1', source: PRIVATE_SOURCE },
          change
        )
      ).resolves.toBe(result);
      expect(olsExtension.authorizeAclChange).toHaveBeenCalledWith({
        type: ACL_TYPE,
        id: '1',
        namespace: 'space-a',
        current: expect.objectContaining({ general: { access: ['none'] } }),
        change,
      });
      expect(result.commitAudit).not.toHaveBeenCalled();
    });

    it('rejects an unregistered type with a bad request', async () => {
      await expect(
        helper.authorizeChange(undefined, { type: OTHER_TYPE, id: '1' }, { kind: 'claim' })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(olsExtension.authorizeAclChange).not.toHaveBeenCalled();
    });
  });
});
