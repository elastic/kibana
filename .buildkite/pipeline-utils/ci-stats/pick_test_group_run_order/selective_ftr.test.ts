/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as moon from '../../affected-packages/strategy_moon.ts';
import { FTR_WORKLOADS, getFtrWorkloadEntries } from './ftr_workloads.ts';
import { filterFtrManifestEntries, getFtrSelection } from './selective_ftr.ts';

describe('getFtrSelection', () => {
  const query = jest.spyOn(moon, 'queryMoonTasks');
  const tasks = (...names: string[]) =>
    Object.fromEntries(
      names.map((name) => [
        name,
        {
          args: ['.buildkite/scripts/moon_ftr.ts', name],
          deps: [{ target: 'ftr:shared' }],
        },
      ])
    );
  const files = ['app/index.ts', 'other/index.test.ts', 'docs/page.md'];

  beforeEach(() => {
    query.mockReset().mockReturnValue(tasks(...FTR_WORKLOADS));
  });

  afterAll(() => {
    query.mockRestore();
  });

  it('uses a single affected task query for the entire diff', () => {
    query.mockReturnValue(tasks('observability', 'platform'));
    expect(getFtrSelection(files)).toEqual({
      mode: 'workloads',
      workloads: ['observability', 'platform'],
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith('ftr', files);
  });

  it('respects an explicit solution scope', () => {
    query.mockReturnValue(tasks('security', 'platform'));
    expect(getFtrSelection(files, ['observability', 'security'])).toEqual({ mode: 'full' });
  });

  it.each([
    ['multiple solutions', tasks('platform', 'security', 'search')],
    ['shared inputs', tasks(...FTR_WORKLOADS)],
    ['missing platform coverage', tasks('security')],
    ['a missing solution', tasks('platform')],
    ['an unknown task', tasks('platform', 'other')],
    ['missing dependency', { ...tasks('platform'), search: { args: ['runner', 'search'] } }],
    ['invalid args', { ...tasks('platform'), search: tasks('security').security }],
  ] as const)('keeps full coverage for %s', (_, result) => {
    query.mockReturnValue(result);
    expect(getFtrSelection(files)).toEqual({ mode: 'full' });
  });

  it('skips only after confirming the unfiltered graph is intact', () => {
    query.mockReturnValueOnce({});
    expect(getFtrSelection(files)).toEqual({ mode: 'skip' });
    expect(query).toHaveBeenLastCalledWith('ftr', undefined);
    query.mockReturnValueOnce({}).mockReturnValueOnce(tasks('platform'));
    expect(getFtrSelection(files)).toEqual({ mode: 'full' });
  });

  it('runs everything if Moon fails or the comparison is empty', () => {
    query.mockImplementation(() => {
      throw new Error('Moon timeout');
    });
    expect(getFtrSelection([])).toEqual({ mode: 'full' });
    expect(query).not.toHaveBeenCalled();
    expect(getFtrSelection(files)).toEqual({ mode: 'full' });
  });
});

describe('filterFtrManifestEntries', () => {
  const platform = [
    { path: 'x-pack/platform/test/saved_objects_field_count/config.ts', domain: 'platform' },
    { path: 'x-pack/platform/test/api_integration_deployment_agnostic/config.ts', domain: 'base' },
    {
      path: 'x-pack/platform/test/serverless/functional/configs/security/config.ts',
      domain: 'security',
    },
    { path: 'x-pack/solutions/security/test/config.ts', domain: 'platform' },
  ];
  const observability = {
    path: 'x-pack/solutions/observability/test/config.ts',
    domain: 'observability',
  };
  const security = {
    path: 'x-pack/solutions/security/test/api_integration/config.ts',
    domain: 'security',
  };
  const entries = [...platform, observability, security];

  it('partitions configs exactly once across the runnable workloads', () => {
    expect(getFtrWorkloadEntries(entries, ['platform'])).toEqual(platform);
    expect(FTR_WORKLOADS.flatMap((name) => getFtrWorkloadEntries(entries, [name]))).toEqual(
      entries
    );
  });

  it('keeps platform coverage across manifests and omits only unrelated solution tests', () => {
    expect(
      filterFtrManifestEntries(entries, {
        mode: 'workloads',
        workloads: ['observability', 'platform'],
      })
    ).toEqual([...platform, observability]);
    expect(
      filterFtrManifestEntries(entries, { mode: 'workloads', workloads: ['security', 'platform'] })
    ).toEqual([...platform, security]);
  });

  it('retains platform coverage even when the selected solution has no eligible configs', () => {
    expect(
      filterFtrManifestEntries(entries, { mode: 'workloads', workloads: ['search', 'platform'] })
    ).toEqual(platform);
  });

  it('preserves all or no entries for the other decisions', () => {
    expect(filterFtrManifestEntries(entries, { mode: 'full' })).toEqual(entries);
    expect(filterFtrManifestEntries(entries, { mode: 'skip' })).toEqual([]);
  });
});
