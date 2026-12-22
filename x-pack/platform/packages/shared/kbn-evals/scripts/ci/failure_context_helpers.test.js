/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const {
  failureLogMetadataKey,
  failureLogMetadataKeysForProject,
  TRIAGE_LLM_GATEWAY_CONNECTOR_ID,
  TRIAGE_TOOL_NAME,
  TRIAGE_TOOL,
  TRIAGE_TOOL_CHOICE,
  TRIAGE_MAX_TOKENS,
  resolveTriageConnector,
  buildLlmGatewayChatRequest,
  buildTriageUserPrompt,
  parseTriageGroups,
  runTriageModelStructured,
  runTriageModel,
} = require('./failure_context_helpers');

const SUITE = 'significant-events';

const CONNECTOR = {
  config: {
    providerConfig: {
      url: 'https://llm-gateway.test/v1/chat/completions',
      model_id: 'test/model',
    },
  },
  secrets: { providerSecrets: { api_key: 'sk-test' } },
};

const MESSAGES = [
  { role: 'system', content: 'system' },
  { role: 'user', content: 'user' },
];

const GROUP = {
  error: 'Error: expect(received).toBe(expected)',
  location: 'find_rules.spec.ts:484',
  models: ['eis-openai-gpt-5-4'],
  rootCause: 'Assertion failed; update the expectation.',
};

function toolCallResponse(args) {
  return {
    choices: [
      {
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'call_1',
              type: 'function',
              function: { name: TRIAGE_TOOL_NAME, arguments: args },
            },
          ],
        },
      },
    ],
  };
}

function textResponse(content) {
  return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] };
}

function mockFetchJson(json) {
  return jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: () => Promise.resolve(JSON.stringify(json)),
  });
}

describe('failureLogMetadataKey', () => {
  it('slugifies the suite and project into a stable key', () => {
    expect(failureLogMetadataKey(SUITE, 'eis/openai-gpt-5.4')).toBe(
      'kbn-evals:suite-failure-log:significant-events:eis-openai-gpt-5-4'
    );
  });
});

describe('failureLogMetadataKeysForProject', () => {
  const base = failureLogMetadataKey(SUITE, 'gpt-5');

  it('returns only the unsharded key when no shard keys were recorded', () => {
    expect(failureLogMetadataKeysForProject([], SUITE, 'gpt-5')).toEqual([base]);
  });

  it('returns the unsharded key first, then the shard keys in a stable order', () => {
    const keys = [
      `${base}:features`,
      'kbn-evals:suite-failures:significant-events:gpt-5',
      `${base}:discovery-and-queries`,
      base,
    ];

    expect(failureLogMetadataKeysForProject(keys, SUITE, 'gpt-5')).toEqual([
      base,
      `${base}:discovery-and-queries`,
      `${base}:features`,
    ]);
  });

  it('does not bleed shards of a model whose slug is a prefix of another model', () => {
    const miniBase = failureLogMetadataKey(SUITE, 'gpt-5-mini');
    const keys = [`${base}:features`, `${miniBase}:features`];

    expect(failureLogMetadataKeysForProject(keys, SUITE, 'gpt-5')).toEqual([
      base,
      `${base}:features`,
    ]);
    expect(failureLogMetadataKeysForProject(keys, SUITE, 'gpt-5-mini')).toEqual([
      miniBase,
      `${miniBase}:features`,
    ]);
  });
});

describe('buildLlmGatewayChatRequest', () => {
  it('builds a plain text request by default (weekly rollup path)', () => {
    const { url, headers, body } = buildLlmGatewayChatRequest(CONNECTOR, MESSAGES);

    expect(url).toBe(CONNECTOR.config.providerConfig.url);
    expect(headers.authorization).toBe('Bearer sk-test');
    expect(body).toEqual({
      model: 'test/model',
      messages: MESSAGES,
      temperature: 0.2,
      max_tokens: 800,
    });
  });

  it('adds the tool, forced tool choice, and a larger token budget when asked', () => {
    const { body } = buildLlmGatewayChatRequest(CONNECTOR, MESSAGES, {
      maxTokens: TRIAGE_MAX_TOKENS,
      tools: [TRIAGE_TOOL],
      toolChoice: TRIAGE_TOOL_CHOICE,
    });

    expect(body.max_tokens).toBe(TRIAGE_MAX_TOKENS);
    expect(body.tools).toEqual([TRIAGE_TOOL]);
    expect(body.tool_choice).toEqual({
      type: 'function',
      function: { name: TRIAGE_TOOL_NAME },
    });
  });

  it('throws when the connector is incomplete', () => {
    expect(() => buildLlmGatewayChatRequest({ config: {}, secrets: {} }, MESSAGES)).toThrow(
      'LLM Gateway connector is missing providerConfig.url, providerConfig.model_id, or providerSecrets.api_key'
    );
  });
});

describe('buildTriageUserPrompt', () => {
  it('asks the model to report through the triage tool and bounds the error line', () => {
    const prompt = buildTriageUserPrompt(
      { suiteId: SUITE, failingProjects: ['gpt-5'], models: {} },
      { suiteName: 'Significant Events', suiteId: SUITE, failingProjects: ['gpt-5'] }
    );

    expect(prompt).toContain(`calling the \`${TRIAGE_TOOL_NAME}\` tool`);
    expect(prompt).toContain('at most 200 characters');
    expect(prompt).not.toContain('Return ONLY a JSON object');
  });
});

describe('parseTriageGroups', () => {
  it('parses a clean JSON object', () => {
    expect(parseTriageGroups(JSON.stringify({ groups: [GROUP] }))).toEqual([GROUP]);
  });

  it('coerces loose field types and drops empty groups', () => {
    const raw = JSON.stringify({
      groups: [
        { error: ' boom ', models: 'not-an-array', rootCause: 42 },
        { error: '', location: 'x', models: [], rootCause: '' },
      ],
    });
    expect(parseTriageGroups(raw)).toEqual([
      { error: 'boom', location: '', models: [], rootCause: '42' },
    ]);
  });

  it('returns no groups when "groups" is missing', () => {
    expect(parseTriageGroups('{}')).toEqual([]);
  });

  it('throws on anything that is not JSON, including a missing tool call', () => {
    expect(() => parseTriageGroups('not json')).toThrow('Triage model did not return valid JSON');
    expect(() => parseTriageGroups('{"groups":[{"error":"cut')).toThrow(
      'Triage model did not return valid JSON'
    );
    expect(() => parseTriageGroups(undefined)).toThrow('Triage model did not return valid JSON');
  });
});

const vaultConfigWithBaseUrl = (baseUrl) =>
  Buffer.from(JSON.stringify({ llmGateway: { baseUrl } }), 'utf8').toString('base64');

describe('runTriageModelStructured / runTriageModel (mocked fetch)', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;
  let consoleError;

  beforeEach(() => {
    process.env.KBN_EVALS_CONFIG_B64 = vaultConfigWithBaseUrl('https://llm-gateway.test/v1');
    process.env.LLM_GATEWAY_TOKEN = 'sk-test';
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    consoleError.mockRestore();
  });

  it('sends the tool-forced request and returns the parsed groups', async () => {
    global.fetch = mockFetchJson(toolCallResponse(JSON.stringify({ groups: [GROUP] })));

    const result = await runTriageModelStructured('triage this');

    expect(result).toEqual({ groups: [GROUP], modelId: TRIAGE_LLM_GATEWAY_CONNECTOR_ID });
    expect(global.fetch).toHaveBeenCalledTimes(1);

    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe('https://llm-gateway.test/v1/chat/completions');
    const body = JSON.parse(init.body);
    expect(body.max_tokens).toBe(TRIAGE_MAX_TOKENS);
    expect(body.tools).toEqual([TRIAGE_TOOL]);
    expect(body.tool_choice).toEqual(TRIAGE_TOOL_CHOICE);
    expect(body.messages[1]).toEqual({ role: 'user', content: 'triage this' });
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('returns no groups when the model reports none', async () => {
    global.fetch = mockFetchJson(toolCallResponse('{"groups":[]}'));

    await expect(runTriageModelStructured('triage this')).resolves.toEqual({
      groups: [],
      modelId: TRIAGE_LLM_GATEWAY_CONNECTOR_ID,
    });
  });

  it('logs the redacted raw reply and throws when the model answered in text instead of calling the tool', async () => {
    global.fetch = mockFetchJson(
      textResponse('Sure! Here is my analysis. Authorization: Bearer abc.def.ghi')
    );

    await expect(runTriageModelStructured('triage this')).rejects.toThrow(
      'Triage model did not call the report_triage tool'
    );
    expect(consoleError).toHaveBeenCalledTimes(1);
    const logged = consoleError.mock.calls[0][0];
    expect(logged).toContain('Triage model ignored the tool call. Raw reply:');
    expect(logged).toContain('Sure! Here is my analysis');
    expect(logged).toContain('[REDACTED]');
    expect(logged).not.toContain('abc.def.ghi');
  });

  it('throws when the tool arguments are cut off (malformed JSON bubbles directly, no extra log)', async () => {
    global.fetch = mockFetchJson(toolCallResponse('{"groups":[{"error":"boom","mo'));

    await expect(runTriageModelStructured('triage this')).rejects.toThrow(
      'Triage model did not return valid JSON'
    );
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('keeps the weekly rollup on the plain text request', async () => {
    global.fetch = mockFetchJson(textResponse('- Overall: 1 suite likely retryable.'));

    const result = await runTriageModel('summarize');

    expect(result.summary).toBe('- Overall: 1 suite likely retryable.');
    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(body.max_tokens).toBe(800);
    expect(body).not.toHaveProperty('tools');
    expect(body).not.toHaveProperty('tool_choice');
  });
});

describe('resolveTriageConnector', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    delete process.env.LLM_GATEWAY_TOKEN;
    delete process.env.KBN_EVALS_CONFIG_B64;
    delete process.env.KIBANA_TESTING_AI_CONNECTORS;
  });

  it('builds from vault credentials with the pinned native id, ignoring generated connectors', () => {
    process.env.KBN_EVALS_CONFIG_B64 = vaultConfigWithBaseUrl('https://llm-gateway.example/v1');
    process.env.LLM_GATEWAY_TOKEN = 'sk-test';
    process.env.KIBANA_TESTING_AI_CONNECTORS = Buffer.from(
      JSON.stringify({
        [TRIAGE_LLM_GATEWAY_CONNECTOR_ID]: {
          config: {
            provider: 'openai',
            taskType: 'chat_completion',
            inferenceId: TRIAGE_LLM_GATEWAY_CONNECTOR_ID,
            providerConfig: {
              model_id: 'gemini-3.7-flash-stale',
              url: 'https://example.invalid/chat',
            },
          },
          secrets: { providerSecrets: { api_key: 'sk-generated' } },
        },
      }),
      'utf8'
    ).toString('base64');

    const { connector, modelId } = resolveTriageConnector();

    expect(modelId).toBe('llm-gateway-gemini-3-7-flash');
    expect(connector.config.providerConfig.model_id).toBe('gemini-3.7-flash');
    expect(connector.secrets.providerSecrets.api_key).toBe('sk-test');
  });
});
