/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvalConnector } from './eval_connector';
import { assertRunReasoningEffortApplies } from './reasoning_effort';

const endpoint = {
  type: 'inference_endpoint',
  id: 'eis-model',
  name: 'EIS model',
  inferenceId: '.eis-model',
} as EvalConnector;

const stackConnector = {
  type: 'stack_connector',
  id: 'bedrock-claude',
  name: 'Bedrock Claude',
  actionTypeId: '.bedrock',
} as EvalConnector;

describe('assertRunReasoningEffortApplies', () => {
  const original = process.env.EVAL_REASONING_EFFORT;

  afterEach(() => {
    if (original === undefined) {
      delete process.env.EVAL_REASONING_EFFORT;
    } else {
      process.env.EVAL_REASONING_EFFORT = original;
    }
  });

  it('accepts any connector when the run asks for no effort', () => {
    delete process.env.EVAL_REASONING_EFFORT;

    expect(() => assertRunReasoningEffortApplies(stackConnector)).not.toThrow();
    expect(() => assertRunReasoningEffortApplies(endpoint)).not.toThrow();
  });

  it('accepts an inference endpoint definition when the run asks for an effort', () => {
    process.env.EVAL_REASONING_EFFORT = 'high';

    expect(() => assertRunReasoningEffortApplies(endpoint)).not.toThrow();
  });

  it('fails for a stack connector, which would run at the provider default', () => {
    process.env.EVAL_REASONING_EFFORT = 'high';

    expect(() => assertRunReasoningEffortApplies(stackConnector)).toThrow(
      'Reasoning effort "high" cannot be applied to stack connector "bedrock-claude"'
    );
  });
});
