/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildAiIndexOnboardingPrompt } from './onboarding_prompt';

describe('buildAiIndexOnboardingPrompt', () => {
  const params = {
    aiIndexId: 'my-ai-index',
    aiIndexDest: 'ai-index-ds-my-ai-index',
    kibanaUrl: 'https://my-kibana.example.com',
    isMemoryEnabled: false,
  };

  it('substitutes the AI index id, dest, and Kibana URL values', () => {
    const prompt = buildAiIndexOnboardingPrompt(params);

    expect(prompt).toContain('# You are connecting this project to the "my-ai-index" AI index');
    expect(prompt).toContain('`ai-index-ds-my-ai-index`');
    expect(prompt).toContain('`https://my-kibana.example.com`');
    expect(prompt).toContain('GET /api/context_engine/ai_index/my-ai-index/_describe');
  });

  it('targets this AI index with memories only when _describe shows it takes them', () => {
    const prompt = buildAiIndexOnboardingPrompt(params);

    expect(prompt).toContain(
      'Pass `my-ai-index` in `aiIndexIds` only when `_describe` shows a Memory section for this AI index'
    );
    expect(prompt).not.toContain('short-term');
  });

  it('lists forget as available whether or not memory is on', () => {
    const prompt = buildAiIndexOnboardingPrompt(params);

    expect(prompt).toContain(
      '(plus `platform_context_engine_remember` when memory is on, and `platform_context_engine_forget`)'
    );
  });

  it('accepts an empty field list from describe, because a new AI index has none yet', () => {
    const prompt = buildAiIndexOnboardingPrompt(params);

    expect(prompt).toContain(
      'confirm it returns without an error. A new AI index has no fields yet'
    );
    expect(prompt).not.toContain('confirm a real field list comes back');
  });

  it('hooks up memory and asks for a first conversation, only with memory on', () => {
    const withMemory = buildAiIndexOnboardingPrompt({ ...params, isMemoryEnabled: true });
    const withoutMemory = buildAiIndexOnboardingPrompt(params);

    expect(withMemory).toContain('hook up memory');
    expect(withMemory).toContain('pass `my-ai-index` in `aiIndexIds`');
    expect(withMemory).not.toContain('memory.session');
    expect(withMemory).toContain('Do not save a made-up or test memory.');
    expect(withMemory).toContain('the Kibana page is waiting for them to test you out');
    expect(withMemory).toContain('run a short example conversation');
    expect(withMemory).toContain('Wait for the user to run that conversation before you go on');
    expect(withMemory).toContain('If the remember call fails, tell the user why');
    expect(withoutMemory).not.toContain('hook up memory');
    expect(withoutMemory).not.toContain('run a short example conversation');
  });
});
