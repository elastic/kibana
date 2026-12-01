#!/usr/bin/env node
/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

function tryParseJson(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Parse a value that may be raw JSON or base64-encoded JSON into an object.
 * Returns `{}` when the value is empty or cannot be parsed.
 */
function parseMaybeBase64Json(raw) {
  if (!raw) {
    return {};
  }

  const direct = tryParseJson(raw);
  if (direct) {
    return direct;
  }

  try {
    const decoded = tryParseJson(Buffer.from(raw, 'base64').toString('utf8'));
    return decoded ?? {};
  } catch {
    return {};
  }
}

function parseVaultConfig() {
  const configB64 = process.env.KBN_EVALS_CONFIG_B64 || '';
  if (!configB64) {
    return null;
  }

  try {
    const config = JSON.parse(Buffer.from(configB64, 'base64').toString('utf8'));
    return config && typeof config === 'object' ? config : null;
  } catch {
    return null;
  }
}

// CI notify triage uses this LLM Gateway model. Use the gateway's own model name (see `els models`),
// It must support OpenAI-style tool calling with `tool_choice`.
const TRIAGE_LLM_GATEWAY_MODEL = 'gemini-3.7-flash';

/**
 * Build the CI-notification triage connector. The base URL comes from LLM_GATEWAY_BASE_URL or the
 * vault config, and the token from LLM_GATEWAY_TOKEN.
 */
function buildLlmGatewayConnector() {
  const config = parseVaultConfig();
  const llmGateway = config?.llmGateway;
  const baseUrl = (
    process.env.LLM_GATEWAY_BASE_URL ||
    (llmGateway && typeof llmGateway === 'object' && typeof llmGateway.baseUrl === 'string'
      ? llmGateway.baseUrl
      : '')
  ).replace(/\/+$/, '');
  const token = process.env.LLM_GATEWAY_TOKEN || '';
  if (!baseUrl) {
    throw new Error(
      'LLM Gateway base URL is missing (set LLM_GATEWAY_BASE_URL or llmGateway.baseUrl in KBN_EVALS_CONFIG_B64)'
    );
  }
  if (!token) {
    throw new Error('LLM Gateway token is missing (set LLM_GATEWAY_TOKEN)');
  }

  return {
    config: {
      provider: 'openai',
      taskType: 'chat_completion',
      providerConfig: {
        model_id: TRIAGE_LLM_GATEWAY_MODEL,
        url: `${baseUrl}/chat/completions`,
      },
    },
    secrets: { providerSecrets: { api_key: token } },
  };
}

module.exports = {
  parseMaybeBase64Json,
  parseVaultConfig,
  TRIAGE_LLM_GATEWAY_MODEL,
  buildLlmGatewayConnector,
};
