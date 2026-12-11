/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Runs the whole merge_queue pipeline for example merge groups and snapshots the ordered step ids
// it emits, so a change to the skip decision shows up here. Step bodies are covered by the
// fragment snapshot in `pipeline-utils/step-library`.

import { parse as yamlLoad } from 'yaml';
import type { ChangedFile } from '#pipeline-utils';
import { getKibanaDir } from '#pipeline-utils/utils';

process.chdir(getKibanaDir());

const mockGetMergeQueueChanges = jest.fn();
const mockGetAgentImageConfig = jest.fn();

jest.mock('#pipeline-utils', () => ({
  ...jest.requireActual('#pipeline-utils'),
  getKibanaDir: jest.fn().mockReturnValue('/kibana'),
  getMergeQueueChanges: mockGetMergeQueueChanges,
  getAgentImageConfig: mockGetAgentImageConfig,
}));

interface EmittedStep {
  key?: string;
  label?: string;
  wait?: null;
  env?: { STATUS_CHECKS?: string };
}

const emittedSteps = async (): Promise<EmittedStep[]> => {
  const emitted = new Promise<string>((resolve) => {
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      resolve(String(args[0]));
    });
  });

  await jest.isolateModulesAsync(async () => {
    await import('./pipeline.ts');
  });

  return (yamlLoad(await emitted) as { steps: EmittedStep[] }).steps;
};

const emittedIds = async (): Promise<string[]> =>
  (await emittedSteps()).map(
    ({ key, label, wait }) => key ?? label ?? (wait === null ? 'wait' : 'unknown')
  );

const files = (...filenames: string[]): ChangedFile[] =>
  filenames.map((filename) => ({ filename }));

interface Scenario {
  name: string;
  changes: ChangedFile[] | null;
}

const SCENARIOS: Scenario[] = [
  { name: 'docs-only diff emits only Spoof Status Checks', changes: files('docs/index.md') },
  {
    // The merge group diff lists a rename as a deletion and an addition.
    name: 'rename out of a code path into docs runs the full pipeline',
    changes: files('src/platform/plugins/shared/foo/server/index.ts', 'docs/foo.md'),
  },
  {
    name: '.github/CODEOWNERS plus docs runs the full pipeline',
    changes: files('.github/CODEOWNERS', 'docs/index.md'),
  },
  { name: 'null diff runs the full pipeline', changes: null },
  { name: 'empty diff emits only Spoof Status Checks', changes: [] },
  {
    name: 'code diff runs the full pipeline',
    changes: files('src/platform/plugins/shared/foo/server/index.ts'),
  },
];

describe('merge_queue pipeline scenarios', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    mockGetAgentImageConfig.mockReturnValue('agents:\n  provider: gcp\n');
  });

  it.each(SCENARIOS)('$name', async ({ changes }) => {
    mockGetMergeQueueChanges.mockResolvedValue(changes);

    expect(await emittedIds()).toMatchSnapshot();
  });

  it('runs the full pipeline when the changed-file lookup throws', async () => {
    mockGetMergeQueueChanges.mockRejectedValue(new Error('git failed'));

    expect(await emittedIds()).toContain('build');
  });

  it('publishes kibana-ci with the spoofed checks on the skip path', async () => {
    mockGetMergeQueueChanges.mockResolvedValue(files('docs/index.md'));
    const [spoof] = await emittedSteps();

    expect(spoof.env?.STATUS_CHECKS?.split('\n')).toEqual(
      expect.arrayContaining(['CLA', 'evals gate', 'kibana-ci'])
    );
  });

  it('leaves kibana-ci to Post-Build on the full pipeline', async () => {
    mockGetMergeQueueChanges.mockResolvedValue(files('src/index.ts'));
    const steps = await emittedSteps();
    const spoof = steps.find(({ label }) => label === 'Spoof Status Checks');

    expect(spoof?.env?.STATUS_CHECKS?.split('\n')).not.toContain('kibana-ci');
  });
});
