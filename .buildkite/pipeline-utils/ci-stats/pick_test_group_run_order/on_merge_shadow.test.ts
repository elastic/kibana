/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const mockResolveSelectiveTestingChanges = jest.fn();
const mockGetFtrSelection = jest.fn();
const mockResolveSelectiveTestingContext = jest.fn();

jest.mock('./selective_changes.ts', () => ({
  resolveSelectiveTestingChanges: (...args: unknown[]) =>
    mockResolveSelectiveTestingChanges(...args),
}));
jest.mock('./selective_ftr.ts', () => ({
  ...jest.requireActual('./selective_ftr.ts'),
  getFtrSelection: (...args: unknown[]) => mockGetFtrSelection(...args),
}));
jest.mock('./selective_testing.ts', () => ({
  resolveSelectiveTestingContext: (...args: unknown[]) =>
    mockResolveSelectiveTestingContext(...args),
  filterJestUnitConfigsByAffected: (configs: string[]) => configs.slice(0, 1),
  filterJestIntegrationConfigsByAffected: () => [],
}));

import type { OnMergeSelection } from '../../on-merge/selection.ts';
import { fullSelection } from '../../on-merge/selection.ts';
import { computeOnMergeShadow } from './on_merge_shadow.ts';

const COMMIT = 'c'.repeat(40);
const BASE = 'b'.repeat(40);
const CONFIGS = {
  jestUnitConfigs: ['src/a/jest.config.js', 'src/b/jest.config.js'],
  jestIntegrationConfigs: ['src/a/jest.integration.config.js'],
  ftrManifestEntries: [
    ...Array.from({ length: 3 }, (_, index) => ({ path: `platform-${index}`, domain: 'platform' })),
    {
      path: 'x-pack/platform/test/serverless/functional/configs/security/config.ts',
      domain: 'security',
    },
    ...Array.from({ length: 3 }, (_, index) => ({
      path: `x-pack/solutions/observability/test/config-${index}.ts`,
      domain: 'observability',
    })),
    ...Array.from({ length: 2 }, (_, index) => ({
      path: `x-pack/solutions/security/test/config-${index}.ts`,
      domain: 'security',
    })),
    { path: 'x-pack/solutions/search/test/config.ts', domain: 'search' },
  ],
};

const selection = (overrides: Partial<OnMergeSelection['testTypes']> = {}): OnMergeSelection => ({
  commit: COMMIT,
  base: BASE,
  baseSource: 'github-activity',
  commitCount: 2,
  testTypes: {
    scout: { mode: 'selective' },
    jestUnit: { mode: 'selective' },
    jestIntegration: { mode: 'selective' },
    ftr: { mode: 'selective' },
    ...overrides,
  },
});

describe('computeOnMergeShadow', () => {
  afterEach(() => {
    expect(CONFIGS.ftrManifestEntries).toHaveLength(10);
  });

  beforeEach(() => {
    jest.resetAllMocks();
    mockResolveSelectiveTestingChanges.mockImplementation((_base, _kind, runners) => ({
      jestChanges: runners.jest ? ['src/a/index.ts'] : null,
      ftrChanges: runners.ftr ? ['src/moon/index.ts'] : null,
    }));
    mockGetFtrSelection.mockReturnValue({ mode: 'full' });
    mockResolveSelectiveTestingContext.mockResolvedValue({});
  });

  it('reports the selected configs for selective test types', async () => {
    const result = await computeOnMergeShadow(selection(), CONFIGS);

    expect(mockResolveSelectiveTestingChanges).toHaveBeenCalledWith(BASE, 'on-merge', {
      jest: true,
      ftr: true,
    });
    expect(mockGetFtrSelection).toHaveBeenCalledWith(['src/moon/index.ts']);
    expect(result).toMatchObject({
      changedFiles: 1,
      jestUnit: { total: 2, selected: 1, selectedConfigs: ['src/a/jest.config.js'] },
      jestIntegration: { total: 1, selected: 0 },
      ftr: { total: 10, selected: 10, selection: { mode: 'full' } },
    });
  });

  it('only narrows test types whose decision is selective', async () => {
    const result = await computeOnMergeShadow(
      selection({
        jestIntegration: { mode: 'full', reason: 'ES snapshot changed' },
        ftr: { mode: 'full', reason: 'ES snapshot changed' },
      }),
      CONFIGS
    );

    expect(mockGetFtrSelection).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      jestUnit: { selected: 1 },
      jestIntegration: { selected: 1 },
      ftr: { selected: 10 },
    });
  });

  it('reports FTR as skipped when the diff cannot affect it', async () => {
    mockGetFtrSelection.mockReturnValue({ mode: 'skip' });

    const result = await computeOnMergeShadow(selection(), CONFIGS);

    expect(result.ftr).toMatchObject({
      selected: 0,
      selection: { mode: 'skip' },
    });
  });

  it('counts platform and selected solution configs in the shadow report', async () => {
    mockGetFtrSelection.mockReturnValue({
      mode: 'workloads',
      workloads: ['observability', 'platform'],
    });

    const result = await computeOnMergeShadow(selection(), CONFIGS);

    expect(result.ftr).toMatchObject({
      total: 10,
      selected: 7,
      selection: { mode: 'workloads', workloads: ['observability', 'platform'] },
    });
  });

  it('does not skip FTR when only the Jest comparison reports Scout files', async () => {
    mockResolveSelectiveTestingChanges.mockReturnValue({
      jestChanges: ['src/foo/test/scout/ui/tests/foo.spec.ts'],
      ftrChanges: null,
    });
    const result = await computeOnMergeShadow(selection(), CONFIGS);
    expect(result.ftr.selected).toBe(10);
    expect(mockGetFtrSelection).not.toHaveBeenCalled();
  });

  it('uses only Moon for an FTR-only shadow decision', async () => {
    const full = { mode: 'full', reason: 'forced' } as const;
    const result = await computeOnMergeShadow(
      selection({ jestUnit: full, jestIntegration: full }),
      CONFIGS
    );
    expect(result.changedFiles).toBe(1);
    expect(mockResolveSelectiveTestingChanges).toHaveBeenCalledWith(BASE, 'on-merge', {
      jest: false,
      ftr: true,
    });
    expect(mockResolveSelectiveTestingContext).not.toHaveBeenCalled();
    expect(mockGetFtrSelection).toHaveBeenCalledWith(['src/moon/index.ts']);
  });

  it('reports zero Jest and FTR configs for Scout-test-only diffs', async () => {
    const files = ['x-pack/platform/plugins/foo/test/scout/ui/tests/foo.spec.ts'];
    mockResolveSelectiveTestingChanges.mockReturnValue({ jestChanges: files, ftrChanges: files });
    mockGetFtrSelection.mockReturnValue({ mode: 'skip' });

    const result = await computeOnMergeShadow(selection(), CONFIGS);

    expect(mockResolveSelectiveTestingContext).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      jestUnit: { selected: 0 },
      jestIntegration: { selected: 0 },
      ftr: { selected: 0, selection: { mode: 'skip' } },
    });
  });

  it('reports all configs for a forced full run', async () => {
    const result = await computeOnMergeShadow(fullSelection(COMMIT, 'forced full run'), CONFIGS);

    expect(mockResolveSelectiveTestingChanges).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      changedFiles: null,
      jestUnit: { selected: 2, decision: { mode: 'full', reason: 'forced full run' } },
      jestIntegration: { selected: 1 },
      ftr: { selected: 10 },
    });
  });

  it('reports full FTR when forced even for Scout-only changes', async () => {
    mockResolveSelectiveTestingChanges.mockReturnValue({
      jestChanges: ['src/platform/plugins/shared/discover/test/scout/ui/tests/foo.spec.ts'],
      ftrChanges: null,
    });
    const result = await computeOnMergeShadow(
      selection({ ftr: { mode: 'full', reason: 'previous FTR run failed' } }),
      CONFIGS
    );
    expect(result.ftr).toMatchObject({ selected: 10, selection: { mode: 'full' } });
  });
});
