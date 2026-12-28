/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { addDevOnlySkips, findUndecidedDevOnlyDirs } from './check_dev_only_extraction';

describe('findUndecidedDevOnlyDirs', () => {
  it('returns devOnly packages that own messages and have no extraction decision at or above them', () => {
    const undecided = findUndecidedDevOnlyDirs({
      devOnlyByPackageDir: new Map([
        ['plugins/undecided', true],
        ['plugins/undecided/shipped_child', false],
        ['plugins/dev_tools/skipped', true],
        ['plugins/translated', true],
        ['plugins/shipped', false],
      ]),
      messageFiles: [
        'plugins/undecided/public/app.tsx',
        'plugins/undecided/shipped_child/index.ts',
        'plugins/dev_tools/skipped/public/app.tsx',
        'plugins/translated/public/app.tsx',
        'plugins/shipped/public/app.tsx',
      ],
      pathOverrides: {
        'plugins/dev_tools': { extraction: 'skip', reason: 'dev tools' },
        'plugins/translated': { extraction: 'extract', reason: 'shown to users' },
      },
    });

    expect(undecided).toEqual(['plugins/undecided']);
  });
});

describe('addDevOnlySkips', () => {
  it('keeps an existing untrackedCheck skip and its reason when adding the extraction skip', () => {
    const pathOverrides = addDevOnlySkips(
      { 'plugins/partly_registered': { untrackedCheck: 'skip', reason: 'not registered yet' } },
      ['plugins/partly_registered', 'plugins/dev_only']
    );

    expect(pathOverrides).toEqual({
      'plugins/dev_only': { extraction: 'skip', reason: 'devOnly package, not shipped' },
      'plugins/partly_registered': {
        untrackedCheck: 'skip',
        extraction: 'skip',
        reason: 'not registered yet, devOnly package, not shipped',
      },
    });
  });
});
