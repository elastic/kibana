/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';

import { SERVERLESS_ROLES_ROOT_PATH } from '../paths';
import { buildHeader, COMMON_ROLES_PATH, PROJECT_ROLES_MAPPINGS } from './project_roles';

// These files are generated from elasticsearch-controller, which CI has no access to. Pinning the
// header and the trailing common roles holds the generator to the layout described in project_roles.ts.
describe('committed serverless project roles', () => {
  const commonRolesContents = readFileSync(COMMON_ROLES_PATH, 'utf8').trim();

  it.each(PROJECT_ROLES_MAPPINGS.map(({ target }) => target))('%s is in place', (target) => {
    expect(existsSync(resolve(SERVERLESS_ROLES_ROOT_PATH, target))).toBe(true);
  });

  it.each(PROJECT_ROLES_MAPPINGS.map((entry) => [entry.target, entry.source] as const))(
    '%s still opens with the generated header and ends with the common roles',
    (target, source) => {
      const contents = readFileSync(resolve(SERVERLESS_ROLES_ROOT_PATH, target), 'utf8');

      expect(contents.startsWith(`${buildHeader(source)}\n\n`)).toBe(true);
      expect(contents.trimEnd().endsWith(commonRolesContents)).toBe(true);
    }
  );
});
