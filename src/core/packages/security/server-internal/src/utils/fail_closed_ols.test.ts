/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import type { CoreScopedOlsService } from '@kbn/core-security-server';
import {
  type AccessPolicy,
  AclChangeError,
  buildAclReadFilter,
  type GeneralAccess,
  ObjectAccessError,
  type StoredAcl,
} from '@kbn/ols';

import { createFailClosedOls } from './fail_closed_ols';

const TYPE = 'widget';
const OTHER_TYPE = 'gadget';

const POLICY: AccessPolicy = {
  generalAccess: ['none', 'use', 'edit'],
  defaultGeneralAccess: 'edit',
  entryAccess: ['use'],
  operations: {
    view: { access: 'view', privileges: { savedObject: [{ type: TYPE, operation: 'get' }] } },
    use: { access: 'use', privileges: { api: ['execute-widget'] } },
    edit: { access: 'edit', privileges: { savedObject: [{ type: TYPE, operation: 'update' }] } },
    delete: { access: 'edit', privileges: { savedObject: [{ type: TYPE, operation: 'delete' }] } },
  },
};

const createAcl = (generalAccess: GeneralAccess): StoredAcl => ({
  version: [1],
  owner: { type: ['user'], id: ['u_owner'] },
  general: { access: [generalAccess] },
  entries: [
    { type: ['user'], id: ['u_grantee'], access: ['use'], added_at: ['2026-10-01T00:00:00.000Z'] },
  ],
});

const PRIVATE_OBJECT = { id: 'private', acl: createAcl('none') };
const USABLE_OBJECT = { id: 'usable', acl: createAcl('use') };
const DEFAULT_OBJECT = { id: 'default' };

describe('createFailClosedOls', () => {
  let ols: CoreScopedOlsService;
  beforeEach(() => {
    ols = createFailClosedOls({
      getAccessPolicy: (type) => (type === TYPE ? POLICY : undefined),
    }).asScoped(httpServerMock.createKibanaRequest());
  });

  const authorize = (operation: string, objects: Array<{ id: string; acl?: StoredAcl }>) =>
    ols.authorizeObjectAccess({ type: TYPE, spaceId: 'default', operation, objects });

  it('knows no principal', async () => {
    await expect(ols.getPrincipal()).resolves.toBeUndefined();
  });

  // Only the security delegate can report OLS as disabled.
  it('reports OLS as enabled', () => {
    expect(ols.enabled).toBe(true);
  });

  describe('a type without an access policy', () => {
    const objects = [PRIVATE_OBJECT, DEFAULT_OBJECT];
    const params = { type: OTHER_TYPE, spaceId: 'default', operation: 'edit', objects };

    it('allows each object', async () => {
      await expect(ols.authorizeObjectAccess(params)).resolves.toEqual(
        new Map([
          ['private', { status: 'allowed' }],
          ['default', { status: 'allowed' }],
        ])
      );
      await expect(ols.ensureObjectAccess(params)).resolves.toBeUndefined();
      await expect(
        ols.filterVisible({ type: OTHER_TYPE, spaceId: 'default', objects })
      ).resolves.toEqual(objects);
      await expect(
        ols.getReadFilter({ type: OTHER_TYPE, spaceIds: ['default'] })
      ).resolves.toBeUndefined();
    });

    it('refuses decisions and initial access that need a policy', async () => {
      const error = new AclChangeError(
        'bad_request',
        'Type gadget does not support object-level security (OLS).'
      );

      await expect(ols.getPermissions({ type: OTHER_TYPE, spaceId: 'default' })).rejects.toEqual(
        error
      );
      await expect(
        ols.validateInitialAcl({ type: OTHER_TYPE, spaceId: 'default' })
      ).rejects.toMatchObject({ code: 'bad_request', message: error.message });
    });
  });

  describe('a type with an access policy', () => {
    it('applies the default general access to an object without an ACL', async () => {
      await expect(authorize('view', [DEFAULT_OBJECT])).resolves.toEqual(
        new Map([['default', { status: 'allowed' }]])
      );
      await expect(authorize('edit', [DEFAULT_OBJECT])).resolves.toEqual(
        new Map([['default', { status: 'allowed' }]])
      );
    });

    it('hides an object whose general access is `none`, also from its owner', async () => {
      await expect(authorize('view', [PRIVATE_OBJECT])).resolves.toEqual(
        new Map([['private', { status: 'not_found' }]])
      );
      await expect(
        ols.filterVisible({
          type: TYPE,
          spaceId: 'default',
          objects: [PRIVATE_OBJECT, USABLE_OBJECT],
        })
      ).resolves.toEqual([USABLE_OBJECT]);
    });

    it('allows only the operations that general access permits', async () => {
      await expect(authorize('view', [USABLE_OBJECT])).resolves.toEqual(
        new Map([['usable', { status: 'allowed' }]])
      );
      await expect(authorize('edit', [USABLE_OBJECT])).resolves.toEqual(
        new Map([['usable', { status: 'forbidden', operation: 'edit' }]])
      );
    });

    it('decides from general access only for the full decision', async () => {
      const decision = await ols.getPermissions({
        type: TYPE,
        spaceId: 'default',
        acl: USABLE_OBJECT.acl,
      });

      expect([...decision.operations].sort()).toEqual(['use', 'view']);
    });

    it('throws for the first object that is refused', async () => {
      const promise = ols.ensureObjectAccess({
        type: TYPE,
        spaceId: 'default',
        operation: 'edit',
        objects: [DEFAULT_OBJECT, USABLE_OBJECT, PRIVATE_OBJECT],
      });

      await expect(promise).rejects.toBeInstanceOf(ObjectAccessError);
      await expect(promise).rejects.toMatchObject({
        code: 'forbidden',
        type: TYPE,
        id: 'usable',
        operation: 'edit',
      });
    });

    it('filters a search by general access, without a principal or recovery', async () => {
      await expect(
        ols.getReadFilter({ type: TYPE, spaceIds: ['default', 'space-a'] })
      ).resolves.toEqual(
        buildAclReadFilter({
          policy: POLICY,
          access: 'view',
          recoverySpaces: [],
          ordinarySpaces: ['default', 'space-a'],
        })
      );
    });

    it('accepts the default initial access and refuses other access', async () => {
      await expect(
        ols.validateInitialAcl({ type: TYPE, spaceId: 'default' })
      ).resolves.toBeUndefined();
      await expect(
        ols.validateInitialAcl({
          type: TYPE,
          spaceId: 'default',
          requested: { general: { access: 'none' } },
        })
      ).rejects.toMatchObject({
        code: 'bad_request',
        message: 'Access cannot be set because the caller cannot own the object.',
      });
    });
  });
});
