/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationJudgeOutput } from '../../utils/investigation_types';
import { example, output, step } from '../../utils/test_helpers/tool_trajectory';
import { createRecallUsageEvaluators } from '.';

describe('recall usage', () => {
  const recallOutput = (overrides: Partial<InvestigationJudgeOutput> = {}) =>
    output({
      tool_call_trajectory: [
        step('nightshift_sandbox_view_file', { file_path: '/workspace/wiki/db.md' }),
        step('nightshift_sandbox_view_file', { file_path: '/workspace/memories/one.md' }),
        step('nightshift_sandbox_view_file', { file_path: '/workspace/memories/two.md' }),
      ],
      ...overrides,
    });

  it('scores a redirect by wiki and counts only memories that were read and cited', async () => {
    const prompt = jest.fn().mockResolvedValue({
      wiki_influence: 'redirected',
      wiki_reasoning: 'Switched to the DB after reading it.',
      memories_cited: ['memories/one.md', 'memories/never_read.md'],
      memories_reasoning: 'The report repeats memory one.',
    });
    const [wiki, memories] = createRecallUsageEvaluators(prompt);
    const params = { ...example, output: recallOutput() };
    expect(await wiki.evaluate(params)).toMatchObject({ score: 1, label: 'redirected' });
    expect(await memories.evaluate(params)).toMatchObject({
      score: 1,
      label: 'cited',
      metadata: {
        memories_read: ['memories/one.md', 'memories/two.md'],
        memories_cited: ['memories/one.md'],
      },
    });
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('counts each memory file a recursive grep exposed, not the directory', async () => {
    const prompt = jest.fn().mockResolvedValue({
      wiki_influence: 'none',
      wiki_reasoning: '',
      memories_cited: ['memories/one.md', 'memories/two.md', 'memories'],
      memories_reasoning: '',
    });
    const [, memories] = createRecallUsageEvaluators(prompt);
    const result = await memories.evaluate({
      ...example,
      output: output({
        tool_call_trajectory: [
          {
            tool_id: 'nightshift_sandbox_bash',
            params: { command: 'grep -rn timeout .', working_directory: '/workspace/memories' },
            result: 'exit_code: 0 | stdout: ./one.md:3:timeout\n./two.md:8:timeout',
          },
        ],
        tool_call_count: 1,
      }),
    });
    expect(result).toMatchObject({
      score: 2,
      metadata: { memories_cited: ['memories/one.md', 'memories/two.md'] },
    });
  });

  it('scores a confirmatory wiki read as 0 and an unrecognized label as none', async () => {
    const prompt = jest.fn().mockResolvedValue({
      wiki_influence: 'confirmatory',
      wiki_reasoning: '',
      memories_cited: [],
      memories_reasoning: '',
    });
    const [wiki, memories] = createRecallUsageEvaluators(prompt);
    const params = { ...example, output: recallOutput() };
    expect(await wiki.evaluate(params)).toMatchObject({ score: 0, label: 'confirmatory' });
    expect(await memories.evaluate(params)).toMatchObject({ score: 0, label: 'not_cited' });

    const oddPrompt = jest.fn().mockResolvedValue({ wiki_influence: 'bogus' });
    const [oddWiki] = createRecallUsageEvaluators(oddPrompt);
    expect(await oddWiki.evaluate({ ...example, output: recallOutput() })).toMatchObject({
      score: 0,
      label: 'none',
    });
  });

  it('is n/a, without calling the judge, when no wiki or memory file was read', async () => {
    const prompt = jest.fn().mockResolvedValue({});
    for (const evaluator of createRecallUsageEvaluators(prompt)) {
      expect(await evaluator.evaluate({ ...example, output: output() })).toMatchObject({
        score: null,
        label: 'n/a',
      });
    }
    expect(prompt).not.toHaveBeenCalled();
  });

  it('is n/a for memories when the run produced no answer', async () => {
    const prompt = jest.fn().mockResolvedValue({});
    const [, memories] = createRecallUsageEvaluators(prompt);
    const result = await memories.evaluate({
      ...example,
      output: recallOutput({ structured_report: undefined }),
    });
    expect(result).toMatchObject({ score: null, label: 'n/a' });
    expect(prompt).not.toHaveBeenCalled();
  });
});
