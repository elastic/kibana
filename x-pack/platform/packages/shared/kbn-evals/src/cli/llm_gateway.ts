/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Local setup for the LLM Gateway (Agent Router): sign in through the `els` CLI, list the supported
 * models the gateway offers, and turn them into `KIBANA_TESTING_INFERENCE_ENDPOINTS`.
 */

import { spawn, spawnSync } from 'child_process';
import type { ToolingLog } from '@kbn/tooling-log';
import { loadVaultConfig } from './profiles';

/** The gateway manual's setup guide: access request, installing `els` and signing in. */
export const ELS_SETUP_DOCS_URL =
  'https://backstage.idea.elastichosting.ai/docs/default/component/llm-gateway/manual/#get-started';

const LLM_GATEWAY_CONNECTOR_PREFIX = 'llm-gateway-';
const GENERATOR_SCRIPT =
  'x-pack/platform/packages/shared/kbn-evals/scripts/ci/generate_llm_gateway_connectors.js';

export const ELS_NOT_INSTALLED_MESSAGE = [
  'The `els` CLI is not installed. It signs you in to the LLM Gateway with Okta.',
  `Get access and install it by following: ${ELS_SETUP_DOCS_URL}`,
  'Then run this again, or set LLM_GATEWAY_TOKEN to a token from `els auth login --env prod`.',
].join('\n');

type ConnectorMap = Record<string, Record<string, unknown>>;

export const isLlmGatewayConnectorId = (id: string): boolean =>
  id.startsWith(LLM_GATEWAY_CONNECTOR_PREFIX);

/** The `els` environment: prod, test (UAT) or dev. Keep it in step with `llmGateway.baseUrl`. */
const getElsEnv = (): string => process.env.LLM_GATEWAY_ELS_ENV?.trim() || 'prod';

/**
 * Runs `els` and returns what it prints on stdout. stderr goes to the terminal, so sign-in
 * instructions stay visible while the token is not echoed.
 */
const runEls = (args: string[]): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = spawn('els', args, { stdio: ['inherit', 'pipe', 'inherit'] });
    let stdout = '';

    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.on('error', (error) => {
      reject(
        (error as NodeJS.ErrnoException).code === 'ENOENT'
          ? new Error(ELS_NOT_INSTALLED_MESSAGE)
          : error
      );
    });
    child.on('exit', (code) => {
      if (code === 0) {
        resolve(stdout.trim());
      } else {
        reject(
          new Error(
            `els ${args.join(' ')} failed (exit code ${code}). ` +
              'Check that you are in an AgentRouter Okta group and that the sign-in finished.'
          )
        );
      }
    });
  });

/**
 * Resolves the token the connectors send to the gateway, in priority order:
 * 1. LLM_GATEWAY_TOKEN env var, to pin a token.
 * 2. `els auth login`: reuses your cached sign-in, or opens the browser for Okta when there is none.
 */
export const resolveLlmGatewayToken = async (log: ToolingLog): Promise<string> => {
  const envToken = process.env.LLM_GATEWAY_TOKEN?.trim();
  if (envToken) {
    log.info('Using the LLM Gateway token from LLM_GATEWAY_TOKEN');
    return envToken;
  }

  const elsEnv = getElsEnv();
  log.info(`Getting an LLM Gateway token with: els auth login --env ${elsEnv}`);
  const token = (await runEls(['auth', 'login', '--env', elsEnv])).replace(/\s+/g, '');

  if (!token) {
    throw new Error(`els returned no token. Run: els auth login --env ${elsEnv}`);
  }
  return token;
};

/**
 * The gateway URL and the supported model ids, from `llmGateway` in the config of the profile. Both
 * are required: there is no default URL, and the gateway lists more models than these evals support.
 */
export const resolveLlmGatewayConfig = (
  repoRoot: string,
  profile?: string
): { baseUrl: string; models: string[] } => {
  const llmGateway = loadVaultConfig(repoRoot, profile)?.llmGateway;
  const baseUrl = llmGateway?.baseUrl?.trim().replace(/\/+$/, '');
  const models = llmGateway?.models;
  if (!baseUrl || !Array.isArray(models) || models.length === 0) {
    throw new Error(
      [
        'The LLM Gateway is not configured.',
        'Set "llmGateway.baseUrl" and "llmGateway.models" in your profile config (see x-pack/platform/packages/shared/kbn-evals/scripts/vault/config.example.json), for example:',
        '  "llmGateway": { "baseUrl": "https://llm.idea.elastichosting.ai/v1", "models": ["gemini-3.7-flash"] }',
      ].join('\n')
    );
  }
  return { baseUrl, models };
};

/** Lists the supported models the gateway offers to the token and builds a connector for each. */
export const discoverLlmGatewayConnectors = (
  repoRoot: string,
  baseUrl: string,
  token: string,
  allowedModels: string[]
): ConnectorMap => {
  const result = spawnSync(
    'node',
    [
      GENERATOR_SCRIPT,
      '--format=json',
      `--base-url=${baseUrl}`,
      `--allowed-models=${allowedModels.join(',')}`,
    ],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      // The token travels in the environment, not in the arguments, so `ps` does not show it.
      env: {
        ...process.env,
        LLM_GATEWAY_TOKEN: token,
        EVAL_MODEL_GROUPS: '',
        EVAL_CONNECTOR_ID: '',
      },
    }
  );

  if (result.status !== 0) {
    const stderr = result.stderr?.trim() ?? '';
    throw new Error(
      `LLM Gateway model discovery failed: ${stderr || `exit code ${result.status}`}`
    );
  }

  return JSON.parse(result.stdout) as ConnectorMap;
};

const parseEndpointsEnv = (raw: string | undefined): ConnectorMap => {
  if (!raw) {
    return {};
  }
  for (const text of [raw, Buffer.from(raw, 'base64').toString('utf-8')]) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') {
        return parsed as ConnectorMap;
      }
    } catch {
      // try the next encoding
    }
  }
  return {};
};

/**
 * Makes the gateway connectors available as KIBANA_TESTING_INFERENCE_ENDPOINTS: signs in when
 * needed and lists the models. The URL and the models come from `llmGateway` in the profile's config,
 * and only the supported models are used. Connectors already in the variable (for example from EIS) are kept. Returns the gateway
 * connector ids.
 */
export const ensureLlmGatewayConnectors = async (
  repoRoot: string,
  log: ToolingLog,
  profile?: string
): Promise<string[]> => {
  const { baseUrl, models: allowedModels } = resolveLlmGatewayConfig(repoRoot, profile);
  const token = await resolveLlmGatewayToken(log);

  log.info('Discovering available LLM Gateway models...');
  const connectors = discoverLlmGatewayConnectors(repoRoot, baseUrl, token, allowedModels);
  if (Object.keys(connectors).length === 0) {
    throw new Error('No connectors generated from LLM Gateway models.');
  }
  log.info(`Found ${Object.keys(connectors).length} connector(s)`);

  const existing = parseEndpointsEnv(process.env.KIBANA_TESTING_INFERENCE_ENDPOINTS);
  process.env.KIBANA_TESTING_INFERENCE_ENDPOINTS = Buffer.from(
    JSON.stringify({ ...existing, ...connectors })
  ).toString('base64');

  log.info(
    'The token lasts about an hour, so a run longer than that fails with a 401. ' +
      'Run the command again to get a fresh one.'
  );

  return Object.keys(connectors);
};
