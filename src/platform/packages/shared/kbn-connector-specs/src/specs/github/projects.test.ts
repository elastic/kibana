/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { projectsPath } from './projects';

describe('projectsPath', () => {
  it('builds the path of an organization', () => {
    expect(projectsPath('org', 'elastic')).toBe('/orgs/elastic/projectsV2');
  });

  it('builds the path of a user', () => {
    expect(projectsPath('user', 'octocat')).toBe('/users/octocat/projectsV2');
  });

  it('URL-encodes the owner', () => {
    expect(projectsPath('org', '../admin')).toBe('/orgs/..%2Fadmin/projectsV2');
  });
});
