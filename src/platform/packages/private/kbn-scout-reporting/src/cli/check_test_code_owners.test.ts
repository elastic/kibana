/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CodeOwnersEntry } from '@kbn/code-owners';
import ignore from 'ignore';
import { createHasCodeOwner } from './check_test_code_owners';

const entry = (pattern: string, teams: string[]): CodeOwnersEntry => ({
  pattern,
  teams,
  areas: [],
  matcher: ignore().add(pattern),
});

describe('createHasCodeOwner', () => {
  it('honors an ownerless override and a later specific owner', () => {
    const hasOwner = createHasCodeOwner([
      entry('package/auth_types/aws_iam_role*', ['elastic/workchat-eng']),
      entry('package/auth_types/**', []),
      entry('package', ['elastic/response-ops']),
    ]);

    expect(hasOwner('package/auth_types/aws_iam_role.test.ts')).toBe(true);
    expect(hasOwner('package/auth_types/other.test.ts')).toBe(false);
    expect(hasOwner('package/other.test.ts')).toBe(true);
    expect(hasOwner('outside.test.ts')).toBe(false);
  });

  it('uses the last ownerless rule when ownership changes more than once', () => {
    const hasOwner = createHasCodeOwner([
      entry('package/auth_types/aws_iam_role.test.ts', []),
      entry('package/auth_types/aws_iam_role*', ['elastic/workchat-eng']),
      entry('package/auth_types/**', []),
      entry('package', ['elastic/response-ops']),
    ]);

    expect(hasOwner('package/auth_types/aws_iam_role.test.ts')).toBe(false);
    expect(hasOwner('package/auth_types/aws_iam_role.ts')).toBe(true);
  });
});
