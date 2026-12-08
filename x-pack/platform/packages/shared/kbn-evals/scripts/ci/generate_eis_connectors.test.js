/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const { buildEisConnectors } = require('./generate_eis_connectors');

const MODELS = [
  { inferenceId: '.google-gemini-3.0-pro-chat_completion', modelId: 'google-gemini-3.0-pro' },
  { inferenceId: '.openai-gpt-5.4-chat_completion', modelId: 'openai-gpt-5.4' },
  { inferenceId: '.missing-model-id' },
];

describe('buildEisConnectors', () => {
  it('builds one definition per discovered model and skips incomplete entries', () => {
    expect(buildEisConnectors(MODELS)).toEqual({
      'eis-google-gemini-3-0-pro': {
        name: 'EIS google-gemini-3.0-pro',
        inferenceId: '.google-gemini-3.0-pro-chat_completion',
        provider: 'elastic',
        taskType: 'chat_completion',
        providerConfig: { model_id: 'google-gemini-3.0-pro' },
      },
      'eis-openai-gpt-5-4': {
        name: 'EIS openai-gpt-5.4',
        inferenceId: '.openai-gpt-5.4-chat_completion',
        provider: 'elastic',
        taskType: 'chat_completion',
        providerConfig: { model_id: 'openai-gpt-5.4' },
      },
    });
  });

  it('adds a reasoning effort variant for every eis/<model>@<level> requested', () => {
    const connectors = buildEisConnectors(MODELS, {
      requestedModelGroups: [
        'eis/google-gemini-3.0-pro@high',
        'eis/google-gemini-3.0-pro@low',
        'eis/openai-gpt-5.4',
      ],
    });

    expect(Object.keys(connectors)).toEqual([
      'eis-google-gemini-3-0-pro',
      'eis-openai-gpt-5-4',
      'eis-google-gemini-3-0-pro-effort-high',
      'eis-google-gemini-3-0-pro-effort-low',
    ]);
    expect(connectors['eis-google-gemini-3-0-pro-effort-low']).toEqual({
      name: 'EIS google-gemini-3.0-pro (low reasoning)',
      inferenceId: 'kbn-evals-google-gemini-3-0-pro-effort-low',
      provider: 'elastic',
      taskType: 'chat_completion',
      providerConfig: { model_id: 'google-gemini-3.0-pro' },
      taskTypeConfig: { reasoning: { effort: 'low' } },
    });
  });

  it('throws when a level is requested for a model that was not discovered', () => {
    expect(() =>
      buildEisConnectors(MODELS, { requestedModelGroups: ['eis/unknown-model@high'] })
    ).toThrow(/No EIS model matched "eis\/unknown-model"/);
  });
});
