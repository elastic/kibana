/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { FIXTURE_POLICY } from '../__fixtures__';
import type { StoredAcl } from '../acl';
import { AclChangeError } from '../changes';
import { buildAclReadFilter } from '../read_filter';
import { failClosed } from './fail_closed';

const PRIVATE_ACL: StoredAcl = {
  version: [1],
  owner: { type: ['user'], id: ['u_owner'] },
  general: { access: ['none'] },
  entries: [
    { type: ['user'], id: ['u_grantee'], access: ['use'], added_at: ['2026-01-01T00:00:00Z'] },
  ],
};

const SHARED_ACL: StoredAcl = { ...PRIVATE_ACL, general: { access: ['use'] } };

describe('failClosed', () => {
  describe('#evaluate', () => {
    it('grants general access only, without an owner or recovery', () => {
      const decision = failClosed.evaluate(FIXTURE_POLICY, SHARED_ACL);

      expect(decision.isOwner).toBe(false);
      expect(decision.access).toBe('use');
      expect([...decision.operations].sort()).toEqual(['use', 'view']);
      expect(decision.operationsViaRecovery.size).toBe(0);
    });
  });

  describe('#decide', () => {
    it.each([
      ['an object without an ACL', undefined, 'edit', 'allowed'],
      ['an object that general access shares', SHARED_ACL, 'use', 'allowed'],
      ['an operation above general access', SHARED_ACL, 'edit', 'forbidden'],
      ['a private object, even for its grantee', PRIVATE_ACL, 'view', 'not_found'],
    ] as const)('decides %s', (_, acl, operation, status) => {
      expect(failClosed.decide(FIXTURE_POLICY, acl, operation)).toMatchObject({ status });
    });
  });

  describe('#getReadFilter', () => {
    it('keeps what general access lets anyone view, with no recovery space', () => {
      expect(failClosed.getReadFilter(FIXTURE_POLICY, ['default', 'space-a'])).toEqual(
        buildAclReadFilter({
          policy: FIXTURE_POLICY,
          access: 'view',
          recoverySpaces: [],
          ordinarySpaces: ['default', 'space-a'],
        })
      );
    });
  });

  describe('#prepareInitialAcl', () => {
    it('creates an object without an ACL, so the default general access applies', () => {
      expect(failClosed.prepareInitialAcl(FIXTURE_POLICY)).toBeUndefined();
      expect(
        failClosed.prepareInitialAcl(FIXTURE_POLICY, { general: { access: 'edit' } })
      ).toBeUndefined();
    });

    it('refuses other access, because nobody could own the object', () => {
      expect(() =>
        failClosed.prepareInitialAcl(FIXTURE_POLICY, { general: { access: 'none' } })
      ).toThrow(AclChangeError);
    });
  });
});
