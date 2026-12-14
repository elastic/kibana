/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createInternalToolCallsEvaluator } from './internal_tool_calls_evaluator';

const evaluate = (output: unknown) =>
  createInternalToolCallsEvaluator().evaluate({
    input: {},
    output,
    expected: undefined,
    metadata: null,
  });

describe('createInternalToolCallsEvaluator', () => {
  it('is a CODE evaluator where fewer calls is better', () => {
    const evaluator = createInternalToolCallsEvaluator();
    expect(evaluator.kind).toBe('CODE');
    expect(evaluator.direction).toBe('minimize');
  });

  it('counts attachment tools and the other tools Agent Builder adds, and lists them', async () => {
    await expect(
      evaluate({
        toolCallIds: [
          'attachments.list',
          'platform.core.search',
          'read_file',
          'execute_api',
          'filestore.read',
        ],
      })
    ).resolves.toEqual({
      score: 4,
      label: 'called',
      explanation:
        '4 internal-tool call(s): attachments.list, read_file, execute_api, filestore.read',
    });
  });

  it('scores 0 when the agent called only its own tools', async () => {
    await expect(evaluate({ toolCallIds: ['platform.core.search'] })).resolves.toEqual({
      score: 0,
      label: 'none',
      explanation: null,
    });
    await expect(evaluate({ toolCallIds: [] })).resolves.toMatchObject({ score: 0 });
  });

  it('is N/A when the traces are unavailable', async () => {
    await expect(
      evaluate({ toolCallIds: ['attachments.list'], toolCallsUnavailable: true })
    ).resolves.toMatchObject({ score: null, label: 'N/A' });
  });
});
