/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Model } from '@kbn/inference-common';
import {
  createPrompt,
  InferenceTaskError,
  ModelFamily,
  ModelProvider,
} from '@kbn/inference-common';
import { z } from '@kbn/zod';
import { promptToMessageOptions } from './prompt_to_message_options';
import { RENDER_LIMIT_ERROR_CODE } from './mustache_render_limit_error';

const explodingTemplate = '{{#a}}'.repeat(21) + '{{/a}}'.repeat(21);
const input = { a: [{}, {}] };
const model: Model = { provider: ModelProvider.OpenAI, family: ModelFamily.GPT };

const createTestPrompt = () =>
  createPrompt({
    name: 'test-prompt',
    description: 'test prompt',
    input: z.object({ a: z.array(z.object({})) }),
  });

const getThrownError = (fn: () => void): Error => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('Expected the call to throw');
};

describe('promptToMessageOptions', () => {
  it('rejects an over-budget user template with a 400 render-limit error', () => {
    const prompt = createTestPrompt()
      .version({ template: { mustache: { template: explodingTemplate } } })
      .get();

    const error = getThrownError(() => promptToMessageOptions(prompt, input, model));

    expect(error).toBeInstanceOf(InferenceTaskError);
    expect(error).toMatchObject({ code: RENDER_LIMIT_ERROR_CODE, meta: { status: 400 } });
  });

  it('rejects an over-budget system template with a 400 render-limit error', () => {
    const prompt = createTestPrompt()
      .version({
        system: { mustache: { template: explodingTemplate } },
        template: { static: { content: 'Hello' } },
      })
      .get();

    const error = getThrownError(() => promptToMessageOptions(prompt, input, model));

    expect(error).toBeInstanceOf(InferenceTaskError);
    expect(error).toMatchObject({ code: RENDER_LIMIT_ERROR_CODE, meta: { status: 400 } });
  });
});
