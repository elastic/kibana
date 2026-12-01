/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Local setup for the LLM Gateway (Agent Router): sign in through the `els` CLI, discover the
 * models available to you, and turn them into `KIBANA_TESTING_INFERENCE_ENDPOINTS`.
 *
 * It follows the EIS flow in `init.ts`: sign in only when needed, cache the connector list, and
 * restore it on later runs. The difference is the token. EIS connectors hold no secret, so their
 * cache lasts days. A gateway token expires after about an hour, so the cache keeps the model
 * list only. The token is fetched on every run and put into the connectors in memory.
 */

import { spawn, spawnSync } from 'child_process';
import Fs from 'fs';
import Os from 'os';
import Path from 'path';
import type { ToolingLog } from '@kbn/tooling-log';

export const LLM_GATEWAY_DEFAULT_BASE_URL = 'https://llm.idea.elastichosting.ai/v1';
/** The gateway manual's setup guide: access request, installing `els` and signing in. */
export const ELS_SETUP_DOCS_URL =
  'https://backstage.idea.elastichosting.ai/docs/default/component/llm-gateway/manual/#get-started';

const LLM_GATEWAY_CONNECTOR_PREFIX = 'llm-gateway-';
const GENERATOR_SCRIPT =
  'x-pack/platform/packages/shared/kbn-evals/scripts/ci/generate_llm_gateway_connectors.js';

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export const ELS_NOT_INSTALLED_MESSAGE = [
  'The `els` CLI is not installed. It signs you in to the LLM Gateway with Okta.',
  `Get access and install it by following: ${ELS_SETUP_DOCS_URL}`,
  'Then run this again, or set LLM_GATEWAY_TOKEN to a token from `els auth login --env prod`.',
].join('\n');

type ConnectorMap = Record<string, Record<string, unknown>>;

interface CachedLlmGatewayConnectors {
  baseUrl: string;
  connectors: ConnectorMap;
  fetched_at_ms: number;
}

export const isLlmGatewayConnectorId = (id: string): boolean =>
  id.startsWith(LLM_GATEWAY_CONNECTOR_PREFIX);

export const getLlmGatewayBaseUrl = (): string =>
  (process.env.LLM_GATEWAY_BASE_URL?.trim() || LLM_GATEWAY_DEFAULT_BASE_URL).replace(/\/+$/, '');

/** The `els` environment: prod, test (UAT) or dev. Keep it in step with LLM_GATEWAY_BASE_URL. */
const getElsEnv = (): string => process.env.LLM_GATEWAY_ELS_ENV?.trim() || 'prod';

const getCachePath = (): string =>
  Path.join(Os.homedir(), '.elastic', 'llm-gateway-connectors-cache.json');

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

/** Drops the token, so a connector list can be written to disk. */
export const stripToken = (connectors: ConnectorMap): ConnectorMap =>
  Object.fromEntries(
    Object.entries(connectors).map(([id, connector]) => {
      const withoutSecrets = { ...connector };
      delete withoutSecrets.secrets;
      return [id, withoutSecrets];
    })
  );

/** Puts the token in every connector. */
export const withToken = (connectors: ConnectorMap, token: string): ConnectorMap =>
  Object.fromEntries(
    Object.entries(connectors).map(([id, connector]) => [
      id,
      { ...connector, secrets: { providerSecrets: { api_key: token } } },
    ])
  );

export const readCachedLlmGatewayConnectors = (baseUrl: string): ConnectorMap | undefined => {
  try {
    const cachePath = getCachePath();
    if (!Fs.existsSync(cachePath)) {
      return undefined;
    }

    const cached: CachedLlmGatewayConnectors = JSON.parse(Fs.readFileSync(cachePath, 'utf-8'));
    if (!cached.connectors || !cached.fetched_at_ms || cached.baseUrl !== baseUrl) {
      return undefined;
    }
    if (Date.now() - cached.fetched_at_ms > CACHE_TTL_MS) {
      return undefined;
    }

    return cached.connectors;
  } catch {
    return undefined;
  }
};

/** Writes the connector list without the token. */
export const writeCachedLlmGatewayConnectors = (
  baseUrl: string,
  connectors: ConnectorMap
): void => {
  const cachePath = getCachePath();
  const entry: CachedLlmGatewayConnectors = {
    baseUrl,
    connectors: stripToken(connectors),
    fetched_at_ms: Date.now(),
  };

  Fs.mkdirSync(Path.dirname(cachePath), { recursive: true });
  Fs.writeFileSync(cachePath, JSON.stringify(entry, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });
};

/** Lists the models available to the token and builds a connector for each. */
export const discoverLlmGatewayConnectors = (
  repoRoot: string,
  baseUrl: string,
  token: string
): ConnectorMap => {
  const result = spawnSync('node', [GENERATOR_SCRIPT, '--format=json'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    // The token travels in the environment, not in the arguments, so `ps` does not show it.
    env: {
      ...process.env,
      LLM_GATEWAY_BASE_URL: baseUrl,
      LLM_GATEWAY_TOKEN: token,
      EVAL_MODEL_GROUPS: '',
      EVAL_CONNECTOR_ID: '',
    },
  });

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
 * needed, reuses the cached model list or discovers it, and adds the token. Connectors already in
 * the variable (for example from EIS) are kept. Returns the gateway connector ids.
 */
export const ensureLlmGatewayConnectors = async (
  repoRoot: string,
  log: ToolingLog
): Promise<string[]> => {
  const baseUrl = getLlmGatewayBaseUrl();
  const token = await resolveLlmGatewayToken(log);

  let connectors = readCachedLlmGatewayConnectors(baseUrl);
  if (connectors) {
    log.info(
      `Using cached LLM Gateway connectors (${Object.keys(connectors).length} connector(s)). ` +
        'The list refreshes after a day; delete ~/.elastic/llm-gateway-connectors-cache.json to refresh it now.'
    );
  } else {
    log.info('Discovering available LLM Gateway models...');
    connectors = discoverLlmGatewayConnectors(repoRoot, baseUrl, token);
    if (Object.keys(connectors).length === 0) {
      throw new Error('No connectors generated from LLM Gateway models.');
    }
    writeCachedLlmGatewayConnectors(baseUrl, connectors);
    log.info(`Generated and cached ${Object.keys(connectors).length} connector(s)`);
  }

  const existing = parseEndpointsEnv(process.env.KIBANA_TESTING_INFERENCE_ENDPOINTS);
  process.env.KIBANA_TESTING_INFERENCE_ENDPOINTS = Buffer.from(
    JSON.stringify({ ...existing, ...withToken(connectors, token) })
  ).toString('base64');

  log.info(
    'The token lasts about an hour, so a run longer than that fails with a 401. ' +
      'Run the command again to get a fresh one.'
  );

  return Object.keys(connectors);
};
