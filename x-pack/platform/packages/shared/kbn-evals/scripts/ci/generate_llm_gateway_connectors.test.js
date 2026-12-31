/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const {
  generateLlmGatewayConnectors,
  parseModelList,
  filterRequestedModels,
} = require('./generate_llm_gateway_connectors');

const BASE_URL = 'https://llm-gateway.example/v1';
const TOKEN = 'sk-test';
const ALLOWED = ['openai/gpt-5.4', 'anthropic/claude-sonnet-4.6', 'gemini-3.7-flash'];

function httpJsonFor(models) {
  return async (url) => {
    expect(url).toBe(`${BASE_URL}/models`);
    return { data: models };
  };
}

const modelIdOf = (connector) => connector.providerConfig.model_id;

describe('generateLlmGatewayConnectors', () => {
  it('generates every supported model the gateway lists when no --models are given', async () => {
    const connectors = await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ALLOWED,
      modelsRaw: '',
      httpJsonFn: httpJsonFor([
        { id: 'openai/gpt-5.4' },
        { id: 'anthropic/claude-sonnet-4.6' },
        { id: 'openai/gpt-5.4-image-2' },
        { id: 'gemini-3.7-flash' },
      ]),
    });

    expect(Object.keys(connectors).sort()).toEqual([
      'llm-gateway-anthropic-claude-sonnet-4-6',
      'llm-gateway-gemini-3-7-flash',
      'llm-gateway-openai-gpt-5-4',
    ]);
    expect(modelIdOf(connectors['llm-gateway-openai-gpt-5-4'])).toBe('openai/gpt-5.4');
    expect(modelIdOf(connectors['llm-gateway-anthropic-claude-sonnet-4-6'])).toBe(
      'anthropic/claude-sonnet-4.6'
    );
  });

  it('emits flat InferenceEndpointDefinition entries (not stack-connector shapes)', async () => {
    const connectors = await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ALLOWED,
      modelsRaw: 'openai/gpt-5.4',
      httpJsonFn: httpJsonFor([{ id: 'openai/gpt-5.4' }]),
    });

    expect(connectors['llm-gateway-openai-gpt-5-4']).toEqual({
      name: 'LLM Gateway openai/gpt-5.4',
      inferenceId: 'llm-gateway-openai-gpt-5-4',
      provider: 'openai',
      taskType: 'chat_completion',
      providerConfig: {
        model_id: 'openai/gpt-5.4',
        url: `${BASE_URL}/chat/completions`,
      },
      secrets: {
        providerSecrets: {
          api_key: TOKEN,
        },
      },
    });
  });

  it('includes the evaluation connector when a model filter is set', async () => {
    const connectors = await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ALLOWED,
      modelsRaw: 'eis/openai-gpt-5.4',
      evaluationConnectorId: 'llm-gateway-anthropic-claude-sonnet-4-6',
      httpJsonFn: httpJsonFor([{ id: 'openai/gpt-5.4' }, { id: 'anthropic/claude-sonnet-4.6' }]),
    });

    expect(Object.keys(connectors)).toEqual(['llm-gateway-anthropic-claude-sonnet-4-6']);
    expect(modelIdOf(connectors['llm-gateway-anthropic-claude-sonnet-4-6'])).toBe(
      'anthropic/claude-sonnet-4.6'
    );
  });

  it('fails when a requested model is missing from GET /models', async () => {
    await expect(
      generateLlmGatewayConnectors({
        baseUrl: BASE_URL,
        token: TOKEN,
        allowedModels: [...ALLOWED, 'openai/does-not-exist'],
        modelsRaw: 'openai/gpt-5.4,openai/does-not-exist',
        httpJsonFn: httpJsonFor([{ id: 'openai/gpt-5.4' }]),
      })
    ).rejects.toThrow(/openai\/does-not-exist/);
  });

  it('resolves `llm-gateway/<provider>-<model>` groups against GET /models', async () => {
    const connectors = await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ALLOWED,
      modelsRaw: 'llm-gateway/openai-gpt-5.4,llm-gateway/anthropic-claude-sonnet-4.6',
      httpJsonFn: httpJsonFor([{ id: 'openai/gpt-5.4' }, { id: 'anthropic/claude-sonnet-4.6' }]),
    });

    expect(Object.keys(connectors).sort()).toEqual([
      'llm-gateway-anthropic-claude-sonnet-4-6',
      'llm-gateway-openai-gpt-5-4',
    ]);
    expect(modelIdOf(connectors['llm-gateway-openai-gpt-5-4'])).toBe('openai/gpt-5.4');
  });

  it('generates only the explicitly requested models', async () => {
    const connectors = await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ALLOWED,
      modelsRaw: 'openai/gpt-5.4',
      httpJsonFn: httpJsonFor([{ id: 'openai/gpt-5.4' }, { id: 'anthropic/claude-sonnet-4.6' }]),
    });

    expect(Object.keys(connectors)).toEqual(['llm-gateway-openai-gpt-5-4']);
  });

  it('emits no LLM Gateway connectors when the request is EIS-only', async () => {
    const connectors = await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ALLOWED,
      modelsRaw: 'eis/openai-gpt-5.4',
      httpJsonFn: httpJsonFor([{ id: 'openai/gpt-5.4' }]),
    });

    expect(connectors).toEqual({});
  });
});

describe('the supported model list', () => {
  const lists = (...ids) => httpJsonFor(ids.map((id) => ({ id })));

  it('leaves out the models it does not list, such as GPT and speech models', async () => {
    const connectors = await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ['gemini-3.7-flash', 'gemini-3.8-flash'],
      httpJsonFn: lists('gemini-3.7-flash', 'gpt-5.4', 'whisper', 'gemini-3.8-flash', 'kimi-k2-5'),
    });

    expect(Object.keys(connectors).sort()).toEqual([
      'llm-gateway-gemini-3-7-flash',
      'llm-gateway-gemini-3-8-flash',
    ]);
  });

  it('skips a supported model the gateway does not list', async () => {
    const connectors = await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ['gemini-3.7-flash', 'gemini-4-argon'],
      httpJsonFn: lists('gemini-3.7-flash'),
    });

    expect(Object.keys(connectors)).toEqual(['llm-gateway-gemini-3-7-flash']);
  });

  it('skips a requested model that is not supported with a warning, and keeps the supported ones', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    const connectors = await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ['gemini-3.7-flash', 'gemini-3.8-flash'],
      modelsRaw: 'llm-gateway/gemini-3.7-flash,llm-gateway/gpt-5.4',
      httpJsonFn: lists('gemini-3.7-flash', 'gpt-5.4'),
    });

    expect(Object.keys(connectors)).toEqual(['llm-gateway-gemini-3-7-flash']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('Skipping "llm-gateway/gpt-5.4"');
    expect(warn.mock.calls[0][0]).toContain('Supported: gemini-3.7-flash, gemini-3.8-flash');
    warn.mockRestore();
  });

  it('skips a requested model that is not supported even when the gateway does not list it', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    const connectors = await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ['gemini-3.7-flash'],
      modelsRaw: 'llm-gateway/gemini-3.7-flash,llm-gateway/gpt-9,gpt-10',
      httpJsonFn: lists('gemini-3.7-flash'),
    });

    expect(Object.keys(connectors)).toEqual(['llm-gateway-gemini-3-7-flash']);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0][0]).toContain('Skipping "llm-gateway/gpt-9"');
    expect(warn.mock.calls[1][0]).toContain('Skipping "gpt-10"');
    warn.mockRestore();
  });

  it('fails only for the supported models the gateway does not list', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(
      generateLlmGatewayConnectors({
        baseUrl: BASE_URL,
        token: TOKEN,
        allowedModels: ['gemini-3.7-flash', 'gemini-4-argon'],
        modelsRaw: 'gemini-3.7-flash,gemini-4-argon,gpt-9',
        httpJsonFn: lists('gemini-3.7-flash'),
      })
    ).rejects.toThrow(/gemini-4-argon/);
    await expect(
      generateLlmGatewayConnectors({
        baseUrl: BASE_URL,
        token: TOKEN,
        allowedModels: ['gemini-3.7-flash', 'gemini-4-argon'],
        modelsRaw: 'gemini-3.7-flash,gemini-4-argon,gpt-9',
        httpJsonFn: lists('gemini-3.7-flash'),
      })
    ).rejects.not.toThrow(/gpt-9/);
    warn.mockRestore();
  });

  it('matches a supported model by id, group or connector id', async () => {
    const connectors = await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ['gemini-3.7-flash', 'openai/gpt-5.4'],
      modelsRaw: 'gemini-3.7-flash,llm-gateway/openai-gpt-5.4',
      httpJsonFn: lists('gemini-3.7-flash', 'openai/gpt-5.4'),
    });

    expect(Object.keys(connectors).sort()).toEqual([
      'llm-gateway-gemini-3-7-flash',
      'llm-gateway-openai-gpt-5-4',
    ]);
  });

  it('fails with the supported list when none of the requested models is supported', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const request = {
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ['gemini-3.7-flash', 'gemini-3.8-flash'],
      modelsRaw: 'llm-gateway/gemini-3.7-flsh,llm-gateway/gpt-5.4',
      httpJsonFn: lists('gemini-3.7-flash', 'gemini-3.8-flash', 'gpt-5.4'),
    };

    await expect(generateLlmGatewayConnectors(request)).rejects.toThrow(
      /None of the requested LLM Gateway models is supported/
    );
    await expect(generateLlmGatewayConnectors(request)).rejects.toThrow(
      /llm-gateway\/gemini-3\.7-flsh[\s\S]*llm-gateway\/gpt-5\.4[\s\S]*Supported: gemini-3\.7-flash, gemini-3\.8-flash/
    );
    warn.mockRestore();
  });

  it('fails when the judge is the only requested model and it is not supported', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(
      generateLlmGatewayConnectors({
        baseUrl: BASE_URL,
        token: TOKEN,
        allowedModels: ['gemini-3.7-flash'],
        modelsRaw: 'eis/openai-gpt-5.4',
        evaluationConnectorId: 'llm-gateway-gpt-5-4',
        httpJsonFn: lists('gemini-3.7-flash', 'gpt-5.4'),
      })
    ).rejects.toThrow(/llm-gateway-gpt-5-4/);
    warn.mockRestore();
  });

  it('collects the models it skips for the caller', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const skipped = [];

    await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ['gemini-3.7-flash'],
      modelsRaw: 'llm-gateway/gemini-3.7-flash,llm-gateway/gpt-5.4,gpt-10',
      evaluationConnectorId: 'llm-gateway-whisper',
      skipped,
      httpJsonFn: lists('gemini-3.7-flash', 'gpt-5.4', 'whisper'),
    });

    expect(skipped).toEqual(['llm-gateway/gpt-5.4', 'gpt-10', 'llm-gateway-whisper']);
    warn.mockRestore();
  });

  it('leaves the skipped list empty when every requested model is supported', async () => {
    const skipped = [];

    await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ['gemini-3.7-flash'],
      modelsRaw: 'llm-gateway/gemini-3.7-flash',
      skipped,
      httpJsonFn: lists('gemini-3.7-flash'),
    });

    expect(skipped).toEqual([]);
  });

  it('warns about a judge that is not supported and leaves it out', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    const connectors = await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ['gemini-3.7-flash'],
      evaluationConnectorId: 'llm-gateway-gpt-5-4',
      httpJsonFn: lists('gemini-3.7-flash', 'gpt-5.4'),
    });

    expect(Object.keys(connectors)).toEqual(['llm-gateway-gemini-3-7-flash']);
    expect(warn.mock.calls[0][0]).toContain('Skipping "llm-gateway-gpt-5-4"');
    warn.mockRestore();
  });

  it('does not warn about the models it leaves out of the default listing', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ['gemini-3.7-flash'],
      httpJsonFn: lists('gemini-3.7-flash', 'gpt-5.4', 'whisper'),
    });

    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('adds a supported judge to the default listing', async () => {
    const connectors = await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ['gemini-3.7-flash', 'gemini-3.8-flash'],
      evaluationConnectorId: 'llm-gateway-gemini-3-8-flash',
      httpJsonFn: lists('gemini-3.7-flash', 'gemini-3.8-flash'),
    });

    expect(Object.keys(connectors).sort()).toEqual([
      'llm-gateway-gemini-3-7-flash',
      'llm-gateway-gemini-3-8-flash',
    ]);
  });

  it.each([[undefined], [[]]])('is required: %p', async (allowedModels) => {
    await expect(
      generateLlmGatewayConnectors({
        baseUrl: BASE_URL,
        token: TOKEN,
        allowedModels,
        httpJsonFn: lists('gemini-3.7-flash'),
      })
    ).rejects.toThrow(/supported model list is empty/);
  });
});

describe('reasoning effort variants', () => {
  const models = [{ id: 'openai/gpt-5.4' }];

  it('generates the base definition plus one variant per @<level>', async () => {
    const connectors = await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ALLOWED,
      modelsRaw: 'llm-gateway/openai-gpt-5.4@low,llm-gateway/openai-gpt-5.4@high',
      httpJsonFn: httpJsonFor(models),
    });

    expect(Object.keys(connectors)).toEqual([
      'llm-gateway-openai-gpt-5-4',
      'llm-gateway-openai-gpt-5-4-effort-low',
      'llm-gateway-openai-gpt-5-4-effort-high',
    ]);
    expect(connectors['llm-gateway-openai-gpt-5-4-effort-high']).toEqual({
      ...connectors['llm-gateway-openai-gpt-5-4'],
      name: 'LLM Gateway openai/gpt-5.4 (high)',
      reasoningEffort: 'high',
    });
  });

  it('resolves a judge named as a variant through its base model and generates the variant', async () => {
    const connectors = await generateLlmGatewayConnectors({
      baseUrl: BASE_URL,
      token: TOKEN,
      allowedModels: ALLOWED,
      modelsRaw: 'llm-gateway/openai-gpt-5.4',
      evaluationConnectorId: 'llm-gateway-openai-gpt-5-4-effort-low',
      httpJsonFn: httpJsonFor(models),
    });

    expect(Object.keys(connectors)).toEqual([
      'llm-gateway-openai-gpt-5-4',
      'llm-gateway-openai-gpt-5-4-effort-low',
    ]);
  });
});

describe('filterRequestedModels', () => {
  it('strips @<level> and dedupes, so a variant resolves to its base model', () => {
    expect(
      filterRequestedModels(
        parseModelList('llm-gateway/openai-gpt-5.4@low,llm-gateway/openai-gpt-5.4@high')
      )
    ).toEqual(['llm-gateway/openai-gpt-5.4']);
  });

  it('drops EIS groups and keeps LLM Gateway groups and native ids', () => {
    expect(
      filterRequestedModels(
        parseModelList('eis/openai-gpt-5.4,llm-gateway/openai-gpt-5.4,openai/gpt-5.4')
      )
    ).toEqual(['llm-gateway/openai-gpt-5.4', 'openai/gpt-5.4']);
  });
});
