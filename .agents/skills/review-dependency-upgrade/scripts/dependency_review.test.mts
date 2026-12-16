/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { diffManifests } from './dependency_review.mts';

describe('dependency changes', () => {
  it('keeps global and parent-specific pins separate from a direct dependency', () => {
    const before = {
      dependencies: { '@scope/pkg': '1.2.3' },
      resolutions: { '**/@scope/pkg': '1.2.3', 'parent/@scope/pkg': '1.1.0' },
    };
    const after = {
      ...before,
      resolutions: { '**/@scope/pkg': '1.2.4', 'parent/@scope/pkg': '2.0.0' },
    };
    assert.deepEqual(diffManifests(before, after).packages, [
      {
        name: '@scope/pkg',
        entries: [
          {
            section: 'resolutions',
            key: '**/@scope/pkg',
            from: '1.2.3',
            to: '1.2.4',
            change: 'patch',
          },
          {
            section: 'resolutions',
            key: 'parent/@scope/pkg',
            from: '1.1.0',
            to: '2.0.0',
            change: 'major',
          },
        ],
      },
    ]);
  });

  it('ignores non-dependency fields and local workspaces while preserving type removals', () => {
    const before = {
      version: '1.0.0',
      dependencies: { '@kbn/example': 'link:packages/old' },
      devDependencies: { '@types/example': '1.0.0' },
    };
    const after = { version: '2.0.0', dependencies: { '@kbn/example': 'link:packages/new' } };
    assert.deepEqual(diffManifests(before, after), {
      packages: [
        {
          name: '@types/example',
          entries: [
            {
              section: 'devDependencies',
              key: '@types/example',
              from: '1.0.0',
              to: undefined,
              change: 'removed',
            },
          ],
        },
      ],
      internal: ['@kbn/example'],
    });
  });

  it('retains the override selector and does not report a range or alias change as a patch', () => {
    const before = {
      dependencies: { alias: 'npm:old-package@1.2.3', range: '^1.2.3' },
      pnpm: { overrides: { 'parent@^1>@scope/pkg@^1': '1.2.3' } },
    };
    const after = {
      dependencies: { alias: 'npm:new-package@1.2.4', range: '~1.2.3' },
      pnpm: { overrides: { 'parent@^1>@scope/pkg@^1': '1.2.4' } },
    };
    const packages = diffManifests(before, after).packages;
    assert.deepEqual(
      packages.map(({ name, entries }) => [name, entries[0].change]),
      [
        ['alias', 'unknown'],
        ['range', 'range'],
        ['@scope/pkg', 'patch'],
      ]
    );
    assert.equal(packages[2].entries[0].key, 'parent@^1>@scope/pkg@^1');
  });
});
