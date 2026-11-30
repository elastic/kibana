/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const { TRIAGE_LLM_GATEWAY_MODEL, buildLlmGatewayConnectorFromVault } = require('./ai_connectors');

describe('buildLlmGatewayConnectorFromVault', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    delete process.env.LLM_GATEWAY_BASE_URL;
    delete process.env.LLM_GATEWAY_API_KEY;
    delete process.env.KBN_EVALS_CONFIG_B64;
  });

  it('always uses the gateway model name (does not reverse a slugified connector id)', () => {
    process.env.LLM_GATEWAY_BASE_URL = 'https://llm-gateway.example/v1';
    process.env.LLM_GATEWAY_API_KEY = 'sk-test';

    const connector = buildLlmGatewayConnectorFromVault();

    expect(connector.config.providerConfig.model_id).toBe(TRIAGE_LLM_GATEWAY_MODEL);
    expect(connector.config.providerConfig.url).toBe(
      'https://llm-gateway.example/v1/chat/completions'
    );
    expect(connector.secrets.providerSecrets.api_key).toBe('sk-test');
  });

  it('reads LLM Gateway credentials from KBN_EVALS_CONFIG_B64', () => {
    process.env.KBN_EVALS_CONFIG_B64 = Buffer.from(
      JSON.stringify({
        llmGateway: { baseUrl: 'https://llm-gateway.example/v1', apiKey: 'sk-vault' },
      }),
      'utf8'
    ).toString('base64');

    const connector = buildLlmGatewayConnectorFromVault();

    expect(connector.config.providerConfig.model_id).toBe('google/gemini-3.7-flash');
    expect(connector.secrets.providerSecrets.api_key).toBe('sk-vault');
  });

  it('throws when LLM Gateway credentials are missing', () => {
    expect(() => buildLlmGatewayConnectorFromVault()).toThrow(
      /LLM Gateway credentials are missing/
    );
  });
});
