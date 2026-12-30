/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getReleasePlatform } from './base_build';

describe('getReleasePlatform', () => {
  it('maps Node names to the names of release archives', () => {
    expect(getReleasePlatform('darwin', 'arm64')).toBe('darwin-aarch64');
    expect(getReleasePlatform('linux', 'x64')).toBe('linux-x86_64');
  });

  it('fails for a platform without a released build', () => {
    expect(() => getReleasePlatform('win32', 'x64')).toThrow(/no released builds/);
  });
});
