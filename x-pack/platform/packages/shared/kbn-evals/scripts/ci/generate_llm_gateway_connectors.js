#!/usr/bin/env node
/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Generate `KIBANA_TESTING_INFERENCE_ENDPOINTS` payload for @kbn/evals from the LLM Gateway
 * (Agent Router).
 *
 * This script:
 * - fetches the models the gateway lists for this token via GET {baseUrl}/models
 *   (OpenAI-compatible)
 * - emits a `chat_completion` inference endpoint definition per requested model
 *   (`--models` / `EVAL_MODEL_GROUPS`) that is in the supported models (`--allowed-models`, from
 *   `llmGateway.models` in the vault config). A requested model outside that list is skipped.
 * - when none are requested, emits every supported model the gateway lists
 * - skips EIS (`eis/*`) entries (handled separately)
 *
 * Auth: LLM Gateway token via Authorization Bearer.
 */

const { writeFileSync } = require('fs');
const { slugifyId } = require('./slugify_id');
const {
  addReasoningEffortVariants,
  parseModelGroup,
  splitReasoningEffortVariantId,
} = require('./connector_matching');

function warnUnsupported(requested, allowedModels, skipped) {
  skipped.push(requested);
  console.warn(
    `Skipping "${requested}": it is not in the supported models (llmGateway.models). Supported: ${allowedModels.join(', ')}`
  );
}

function parseArgs(argv, { defaults = {} } = {}) {
  const out = { ...defaults };
  const rest = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      rest.push(...argv.slice(i + 1));
      break;
    }

    if (!arg.startsWith('--')) {
      rest.push(arg);
      continue;
    }

    const eqIdx = arg.indexOf('=');
    if (eqIdx !== -1) {
      const key = arg.slice(2, eqIdx);
      const value = arg.slice(eqIdx + 1);
      out[key] = value;
      continue;
    }

    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next == null || next.startsWith('--')) {
      out[key] = 'true';
      continue;
    }

    out[key] = next;
    i++;
  }

  out._ = rest;
  return out;
}

function die(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function getArg(argv, name) {
  return argv[name];
}

function parseModelList(raw) {
  if (!raw) return [];
  return String(raw)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// LLM Gateway groups and native ids to resolve against GET /models, EIS groups dropped and any
// `@<level>` stripped: a variant resolves to the same model as its base; the effort is added back
// by `addReasoningEffortVariants` once the base definition exists.
function filterRequestedModels(models) {
  const bases = models
    .filter((m) => m && !m.startsWith('eis/'))
    .map((m) => parseModelGroup(m).base);
  return [...new Set(bases)];
}

async function httpJson(url, token) {
  if (typeof fetch !== 'function') {
    die('Global fetch is not available in this Node runtime.');
  }

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  const text = await res.text();
  if (!res.ok) {
    die(`LLM Gateway request failed: ${res.status} ${res.statusText}\n${text}`);
  }

  try {
    return JSON.parse(text);
  } catch {
    die(`Failed to parse LLM Gateway JSON response from ${url}\n${text}`);
  }
}

async function fetchAvailableModels(baseUrl, token, httpJsonFn = httpJson) {
  const response = await httpJsonFn(`${baseUrl}/models`, token);
  const entries = response && Array.isArray(response.data) ? response.data : [];
  const byId = new Set();
  const byConnectorId = new Map();

  for (const entry of entries) {
    const id = entry && typeof entry === 'object' ? entry.id : undefined;
    if (typeof id !== 'string' || !id.trim()) continue;
    const modelId = id.trim();
    const connectorId = `llm-gateway-${slugifyId(modelId)}`;
    byId.add(modelId);
    byConnectorId.set(connectorId, modelId);
  }

  return { byId, byConnectorId };
}

// A model id, its connector id (`llm-gateway-<slug>`) and its model group (`llm-gateway/<model>`) all give the same key.
function modelKey(name) {
  const value = String(name).trim();
  const bare =
    value.startsWith('llm-gateway/') || value.startsWith('llm-gateway-')
      ? value.slice('llm-gateway/'.length)
      : value;
  return slugifyId(bare);
}

function resolveModelId(requested, { byId, byConnectorId }) {
  if (byId.has(requested)) {
    return requested;
  }
  if (byConnectorId.has(requested)) {
    return byConnectorId.get(requested);
  }
  if (requested.startsWith('llm-gateway/')) {
    return byConnectorId.get(`llm-gateway-${slugifyId(requested.slice('llm-gateway/'.length))}`);
  }
  return undefined;
}

/**
 * @param {{
 *   baseUrl: string,
 *   token: string,
 *   allowedModels: string[],
 *   modelsRaw?: string,
 *   evaluationConnectorId?: string,
 *   skipped?: string[],
 *   httpJsonFn?: (url: string, token: string) => Promise<object>,
 * }} options
 * `skipped` collects the requested models that were left out because they are not supported.
 * @returns {Promise<Record<string, object>>}
 */
async function generateLlmGatewayConnectors({
  baseUrl,
  token,
  allowedModels,
  modelsRaw = '',
  evaluationConnectorId = '',
  skipped = [],
  httpJsonFn = httpJson,
}) {
  if (!Array.isArray(allowedModels) || allowedModels.length === 0) {
    throw new Error(
      'The supported model list is empty: set llmGateway.models in the config to the gateway model ids these evals support.'
    );
  }
  const allowedKeys = new Set(allowedModels.map(modelKey));
  const isSupported = (name) => allowedKeys.has(modelKey(name));

  const rawList = parseModelList(modelsRaw);
  // A judge named as a variant (`llm-gateway-x-effort-high`) needs its base resolved and the variant
  // generated like any other `<group>@<level>` request.
  const { baseId: evalConnectorId, reasoningEffort: judgeEffort } = splitReasoningEffortVariantId(
    String(evaluationConnectorId).trim()
  );
  if (rawList.length > 0 && evalConnectorId.startsWith('llm-gateway-')) {
    rawList.push(judgeEffort ? `${evalConnectorId}@${judgeEffort}` : evalConnectorId);
  }

  const requested = filterRequestedModels(rawList);
  const available = await fetchAvailableModels(baseUrl, token, httpJsonFn);

  if (requested.length === 0 && rawList.length > 0) {
    return {};
  }

  const missing = [];
  const resolved = [];

  if (requested.length === 0) {
    for (const modelId of available.byId) {
      if (isSupported(modelId)) {
        resolved.push(modelId);
      }
    }

    if (evalConnectorId.startsWith('llm-gateway-')) {
      if (!isSupported(evalConnectorId)) {
        warnUnsupported(evalConnectorId, allowedModels, skipped);
      } else {
        const judgeModelId = resolveModelId(evalConnectorId, available);
        if (!judgeModelId) {
          missing.push(evalConnectorId);
        } else if (!resolved.includes(judgeModelId)) {
          resolved.push(judgeModelId);
        }
      }
    }
  } else {
    for (const requestedModel of requested) {
      if (!isSupported(requestedModel)) {
        warnUnsupported(requestedModel, allowedModels, skipped);
        continue;
      }
      const modelId = resolveModelId(requestedModel, available);
      if (!modelId) {
        missing.push(requestedModel);
        continue;
      }
      resolved.push(modelId);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `LLM Gateway model(s) not found via GET ${baseUrl}/models:\n` +
        missing.map((m) => `  - ${m}`).join('\n')
    );
  }

  if (requested.length > 0 && resolved.length === 0 && skipped.length > 0) {
    throw new Error(
      'None of the requested LLM Gateway models is supported (llmGateway.models):\n' +
        skipped.map((m) => `  - ${m}`).join('\n') +
        `\nSupported: ${allowedModels.join(', ')}`
    );
  }

  const chatUrl = `${baseUrl}/chat/completions`;
  const connectors = {};
  for (const modelId of [...new Set(resolved)]) {
    const connectorId = `llm-gateway-${slugifyId(modelId)}`;
    connectors[connectorId] = {
      name: `LLM Gateway ${modelId}`,
      inferenceId: connectorId,
      provider: 'openai',
      taskType: 'chat_completion',
      providerConfig: {
        model_id: modelId,
        url: chatUrl,
      },
      secrets: {
        providerSecrets: {
          api_key: token,
        },
      },
    };
  }
  return addReasoningEffortVariants(connectors, rawList);
}

async function main() {
  const argv = parseArgs(process.argv.slice(2), {
    defaults: {
      format: 'base64',
    },
  });

  const baseUrl = String(getArg(argv, 'base-url') || '').replace(/\/+$/, '');
  if (!baseUrl) {
    die('The LLM Gateway URL is not set: set llmGateway.baseUrl in the config.');
  }
  const token = process.env.LLM_GATEWAY_TOKEN;
  if (!token) {
    die('The LLM Gateway token is not set: set LLM_GATEWAY_TOKEN.');
  }

  const allowedModels = parseModelList(getArg(argv, 'allowed-models'));
  if (allowedModels.length === 0) {
    die('The supported LLM Gateway models are not set: set llmGateway.models in the config.');
  }

  const modelsRaw = getArg(argv, 'models') || process.env.EVAL_MODEL_GROUPS || '';

  const skipped = [];
  let connectors;
  try {
    connectors = await generateLlmGatewayConnectors({
      baseUrl,
      token,
      allowedModels,
      modelsRaw,
      evaluationConnectorId: process.env.EVAL_CONNECTOR_ID,
      skipped,
    });
  } catch (e) {
    die(e && e.message ? e.message : String(e));
  }

  // The skipped models are also in the log as warnings. This lets the caller show them on the build.
  const skippedOut = getArg(argv, 'skipped-out');
  if (skippedOut) {
    writeFileSync(skippedOut, JSON.stringify(skipped));
  }

  const format = String(argv.format || 'base64').toLowerCase();
  const json = JSON.stringify(connectors);
  if (format === 'json') {
    process.stdout.write(`${json}\n`);
    return;
  }

  if (format !== 'base64' && format !== 'b64') {
    die(`Unknown --format "${argv.format}". Use "base64" or "json".`);
  }

  process.stdout.write(`${Buffer.from(json, 'utf-8').toString('base64')}\n`);
}

if (require.main === module) {
  main().catch((e) => {
    die(e && e.stack ? e.stack : String(e));
  });
}

module.exports = {
  parseModelList,
  filterRequestedModels,
  generateLlmGatewayConnectors,
};
