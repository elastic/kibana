/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CiRunCell, CiRunSuiteResult } from '../../../common/ci_runs/ci_runs';
import { resolveBuildExperiments } from './build_experiments';

const cell = (connectorId: string, urls: string[]): CiRunCell => ({
  connector_id: connectorId,
  state: 'passed',
  shards: [],
  result_links: urls.map((url) => ({ suite_id: 'smoke', url })),
});

const suites = (cells: CiRunCell[]): CiRunSuiteResult[] => [
  { suite_id: 'smoke', state: 'passed', cells },
];

describe('resolveBuildExperiments', () => {
  it('prefers the experiments in this Kibana', () => {
    expect(
      resolveBuildExperiments({
        localExperimentCount: 2,
        detail: { suites: suites([cell('eis-a', ['https://k/a'])]) },
      })
    ).toEqual({ kind: 'local' });
  });

  it('opens the only experiment directly', () => {
    expect(
      resolveBuildExperiments({
        localExperimentCount: 0,
        detail: { suites: suites([cell('eis-a', ['https://k/a'])]) },
      })
    ).toEqual({ kind: 'external', url: 'https://k/a' });
  });

  it('lists one link per suite and model when there are several', () => {
    expect(
      resolveBuildExperiments({
        localExperimentCount: 0,
        detail: {
          suites: suites([cell('eis-a', ['https://k/a']), cell('eis-b', ['https://k/b'])]),
        },
      })
    ).toEqual({
      kind: 'multiple',
      links: [
        { label: 'smoke · eis-a', url: 'https://k/a' },
        { label: 'smoke · eis-b', url: 'https://k/b' },
      ],
    });
  });

  it('reports when nothing was exported', () => {
    expect(
      resolveBuildExperiments({ localExperimentCount: 0, detail: { suites: suites([]) } })
    ).toEqual({ kind: 'none' });
  });
});
