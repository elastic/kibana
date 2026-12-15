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
import type { RenovateRule } from './dependency_review.mts';
import { diffManifests, resolveOwnership } from './dependency_review.mts';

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

describe('Renovate ownership', () => {
  const defaultDisabled: RenovateRule = { matchDepPatterns: ['.*'], enabled: false };
  const dashboards: RenovateRule = {
    matchDepNames: ['example'],
    matchBaseBranches: ['main'],
    reviewers: ['team:kibana-dashboards'],
    enabled: true,
  };
  const operations: RenovateRule = { ...dashboards, reviewers: ['team:kibana-operations'] };
  const entries = diffManifests(
    { dependencies: { example: '1.2.3' } },
    { dependencies: { example: '1.2.4' } }
  ).packages[0].entries;
  const context = { name: 'example', baseBranch: 'main', entries };

  it('requires an enabled rule applicable to the branch, manager and update type', () => {
    const rule = { ...dashboards, matchManagers: ['npm'], matchUpdateTypes: ['patch'] };
    assert.deepEqual(resolveOwnership([defaultDisabled, rule], context).owners, [
      'team:kibana-dashboards',
    ]);
    assert.equal(
      resolveOwnership([defaultDisabled, rule], { ...context, baseBranch: '8.19' }).status,
      'disabled'
    );
    assert.equal(
      resolveOwnership([defaultDisabled, { ...rule, enabled: false }], context).status,
      'disabled'
    );
    assert.equal(
      resolveOwnership([defaultDisabled, { ...rule, matchManagers: ['github-actions'] }], context)
        .status,
      'disabled'
    );
    assert.equal(
      resolveOwnership([defaultDisabled, { ...rule, matchUpdateTypes: ['major'] }], context).status,
      'disabled'
    );
  });

  it('keeps conflicting reviewer sets as candidates, not two confirmed owners', () => {
    const result = resolveOwnership([defaultDisabled, dashboards, operations], context);
    assert.equal(result.status, 'uncertain');
    assert.deepEqual(result.owners, []);
    assert.deepEqual(result.candidates, ['team:kibana-dashboards', 'team:kibana-operations']);
  });

  it('does not widen the assignment when different pins match different rules', () => {
    const mixed = diffManifests(
      { dependencies: { example: '1.2.3' }, resolutions: { '**/example': '1.2.3' } },
      { dependencies: { example: '1.2.4' }, resolutions: { '**/example': '2.0.0' } }
    ).packages[0].entries;
    const result = resolveOwnership(
      [
        defaultDisabled,
        { ...dashboards, matchUpdateTypes: ['patch'] },
        { ...operations, matchUpdateTypes: ['major'] },
      ],
      { ...context, entries: mixed }
    );
    assert.equal(result.status, 'uncertain');
    assert.deepEqual(result.owners, []);
  });

  it('marks future match criteria as uncertain without claiming an owner', () => {
    const newMatcher = { ...dashboards, matchFileNames: ['elsewhere/package.json'] };
    const result = resolveOwnership([defaultDisabled, newMatcher], context);
    assert.equal(result.status, 'uncertain');
    assert.deepEqual(result.owners, []);
  });

  it('ignores replacement-only rules in offline version-bump lookups', () => {
    const replacement = { matchUpdateTypes: ['replacement'], enabled: false };
    const result = resolveOwnership([defaultDisabled, dashboards, replacement], {
      ...context,
      entries: [],
    });
    assert.equal(result.status, 'assigned');
  });
});
