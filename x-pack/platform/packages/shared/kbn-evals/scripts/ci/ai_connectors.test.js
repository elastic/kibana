/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const { TRIAGE_LLM_GATEWAY_MODEL, buildLlmGatewayConnector } = require('./ai_connectors');

describe('buildLlmGatewayConnector', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    delete process.env.LLM_GATEWAY_BASE_URL;
    delete process.env.LLM_GATEWAY_TOKEN;
    delete process.env.KBN_EVALS_CONFIG_B64;
  });

  it('always uses the gateway model name (does not reverse a slugified connector id)', () => {
    process.env.LLM_GATEWAY_BASE_URL = 'https://llm-gateway.example/v1';
    process.env.LLM_GATEWAY_TOKEN = 'sk-test';

    const connector = buildLlmGatewayConnector();

    expect(connector.config.providerConfig.model_id).toBe(TRIAGE_LLM_GATEWAY_MODEL);
    expect(connector.config.providerConfig.url).toBe(
      'https://llm-gateway.example/v1/chat/completions'
    );
    expect(connector.secrets.providerSecrets.api_key).toBe('sk-test');
  });

  it('reads the base URL from KBN_EVALS_CONFIG_B64 and the token from the environment', () => {
    process.env.KBN_EVALS_CONFIG_B64 = Buffer.from(
      JSON.stringify({ llmGateway: { baseUrl: 'https://llm-gateway.example/v1' } }),
      'utf8'
    ).toString('base64');
    process.env.LLM_GATEWAY_TOKEN = 'sk-env';

    const connector = buildLlmGatewayConnector();

    expect(connector.config.providerConfig.url).toBe(
      'https://llm-gateway.example/v1/chat/completions'
    );
    expect(connector.secrets.providerSecrets.api_key).toBe('sk-env');
  });

  it('throws when the token is missing', () => {
    process.env.LLM_GATEWAY_BASE_URL = 'https://llm-gateway.example/v1';

    expect(() => buildLlmGatewayConnector()).toThrow(/LLM Gateway token is missing/);
  });

  it('throws when the base URL is missing', () => {
    process.env.LLM_GATEWAY_TOKEN = 'sk-env';

    expect(() => buildLlmGatewayConnector()).toThrow(/LLM Gateway base URL is missing/);
  });
});
