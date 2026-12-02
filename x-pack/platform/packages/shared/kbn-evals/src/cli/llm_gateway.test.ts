/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EventEmitter } from 'events';
import { spawn, spawnSync } from 'child_process';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  ELS_SETUP_DOCS_URL,
  discoverLlmGatewayConnectors,
  ensureLlmGatewayConnectors,
  isLlmGatewayConnectorId,
  resolveLlmGatewayToken,
} from './llm_gateway';
import { loadVaultConfig } from './profiles';

jest.mock('child_process');
jest.mock('./profiles');

const mockedSpawn = jest.mocked(spawn);
const mockedSpawnSync = jest.mocked(spawnSync);
const mockedLoadVaultConfig = jest.mocked(loadVaultConfig);

const ALLOWED = ['gemini-3.7-flash', 'gemini-3.8-flash'];

const BASE_URL = 'https://llm-gateway.example/v1';
const CONNECTOR_ID = 'llm-gateway-gemini-3-7-flash';

const connectors = (token?: string) => ({
  [CONNECTOR_ID]: {
    name: 'LLM Gateway gemini-3.7-flash',
    inferenceId: CONNECTOR_ID,
    provider: 'openai',
    taskType: 'chat_completion',
    providerConfig: { model_id: 'gemini-3.7-flash', url: `${BASE_URL}/chat/completions` },
    ...(token ? { secrets: { providerSecrets: { api_key: token } } } : {}),
  },
});

const makeLog = () => ({ info: jest.fn(), warning: jest.fn() }) as unknown as ToolingLog;

/** Makes `els` print `stdout` and exit with `code`, or fail to start with `error`. */
const fakeEls = ({
  stdout = '',
  code = 0,
  error,
}: {
  stdout?: string;
  code?: number;
  error?: Error;
}) => {
  mockedSpawn.mockImplementation((() => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter() });
    setImmediate(() => {
      if (error) {
        child.emit('error', error);
        return;
      }
      if (stdout) {
        child.stdout.emit('data', Buffer.from(stdout));
      }
      child.emit('exit', code);
    });
    return child;
  }) as unknown as typeof spawn);
};

const fakeDiscovery = (found: object) => {
  mockedSpawnSync.mockReturnValue({
    status: 0,
    stdout: `${JSON.stringify(found)}\n`,
    stderr: '',
  } as unknown as ReturnType<typeof spawnSync>);
};

const decodeEndpointsEnv = () =>
  JSON.parse(Buffer.from(process.env.KIBANA_TESTING_INFERENCE_ENDPOINTS!, 'base64').toString());

describe('llm gateway setup', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.LLM_GATEWAY_TOKEN;
    delete process.env.LLM_GATEWAY_ELS_ENV;
    delete process.env.KIBANA_TESTING_INFERENCE_ENDPOINTS;

    mockedSpawn.mockReset();
    mockedSpawnSync.mockReset();
    mockedLoadVaultConfig.mockReset();
    mockedLoadVaultConfig.mockReturnValue({
      llmGateway: { baseUrl: BASE_URL, models: ALLOWED },
    } as unknown as ReturnType<typeof loadVaultConfig>);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  describe('isLlmGatewayConnectorId', () => {
    it('matches only llm-gateway ids', () => {
      expect(isLlmGatewayConnectorId('llm-gateway-claude-haiku-4-5')).toBe(true);
      expect(isLlmGatewayConnectorId('eis-claude-haiku-4-5')).toBe(false);
    });
  });

  describe('resolveLlmGatewayToken', () => {
    it('uses LLM_GATEWAY_TOKEN without calling els', async () => {
      process.env.LLM_GATEWAY_TOKEN = ' pinned ';

      await expect(resolveLlmGatewayToken(makeLog())).resolves.toBe('pinned');
      expect(mockedSpawn).not.toHaveBeenCalled();
    });

    it('signs in through els for the prod environment by default', async () => {
      fakeEls({ stdout: 'els-token\n' });

      await expect(resolveLlmGatewayToken(makeLog())).resolves.toBe('els-token');
      expect(mockedSpawn).toHaveBeenCalledWith('els', ['auth', 'login', '--env', 'prod'], {
        stdio: ['inherit', 'pipe', 'inherit'],
      });
    });

    it('signs in for the environment in LLM_GATEWAY_ELS_ENV', async () => {
      process.env.LLM_GATEWAY_ELS_ENV = 'test';
      fakeEls({ stdout: 'uat-token' });

      await resolveLlmGatewayToken(makeLog());

      expect(mockedSpawn).toHaveBeenCalledWith(
        'els',
        ['auth', 'login', '--env', 'test'],
        expect.anything()
      );
    });

    it('explains how to install els when it is missing', async () => {
      fakeEls({ error: Object.assign(new Error('spawn els ENOENT'), { code: 'ENOENT' }) });

      await expect(resolveLlmGatewayToken(makeLog())).rejects.toThrow(ELS_SETUP_DOCS_URL);
    });

    it('fails when els exits with an error', async () => {
      fakeEls({ code: 1 });

      await expect(resolveLlmGatewayToken(makeLog())).rejects.toThrow(/exit code 1/);
    });

    it('fails when els prints no token', async () => {
      fakeEls({ stdout: '\n' });

      await expect(resolveLlmGatewayToken(makeLog())).rejects.toThrow(/returned no token/);
    });
  });

  describe('discoverLlmGatewayConnectors', () => {
    it('passes the token in the environment, not in the arguments', () => {
      fakeDiscovery(connectors('secret'));

      expect(discoverLlmGatewayConnectors('/repo', BASE_URL, 'secret', ALLOWED)).toEqual(
        connectors('secret')
      );

      const [command, args, options] = mockedSpawnSync.mock.calls[0] as [
        string,
        string[],
        { cwd: string; env: Record<string, string> },
      ];
      expect(command).toBe('node');
      expect(args.join(' ')).not.toContain('secret');
      expect(args).toContain(`--base-url=${BASE_URL}`);
      expect(args).toContain('--allowed-models=gemini-3.7-flash,gemini-3.8-flash');
      expect(options.cwd).toBe('/repo');
      expect(options.env).toMatchObject({
        LLM_GATEWAY_TOKEN: 'secret',
        EVAL_MODEL_GROUPS: '',
      });
    });

    it('reports why discovery failed', () => {
      mockedSpawnSync.mockReturnValue({
        status: 1,
        stdout: '',
        stderr: 'LLM Gateway request failed: 401 Unauthorized',
      } as unknown as ReturnType<typeof spawnSync>);

      expect(() => discoverLlmGatewayConnectors('/repo', BASE_URL, 'secret', ALLOWED)).toThrow(
        /401 Unauthorized/
      );
    });
  });

  describe('ensureLlmGatewayConnectors', () => {
    it('exports the connectors that discovery returns, with the token', async () => {
      fakeEls({ stdout: 'token-1' });
      fakeDiscovery(connectors('token-1'));

      await expect(ensureLlmGatewayConnectors('/repo', makeLog())).resolves.toEqual([CONNECTOR_ID]);

      expect(decodeEndpointsEnv()).toEqual(connectors('token-1'));
      expect(mockedSpawnSync.mock.calls[0][2]).toMatchObject({
        env: expect.objectContaining({ LLM_GATEWAY_TOKEN: 'token-1' }),
      });
    });

    it('signs in and lists the models on every run', async () => {
      fakeEls({ stdout: 'token-2' });
      fakeDiscovery(connectors('token-2'));

      await ensureLlmGatewayConnectors('/repo', makeLog());
      await ensureLlmGatewayConnectors('/repo', makeLog());

      expect(mockedSpawn).toHaveBeenCalledTimes(2);
      expect(mockedSpawnSync).toHaveBeenCalledTimes(2);
    });

    it('keeps connectors that are already in the environment', async () => {
      const eis = { 'eis-claude-haiku-4-5': { name: 'EIS claude-haiku-4-5', provider: 'elastic' } };
      process.env.KIBANA_TESTING_INFERENCE_ENDPOINTS = Buffer.from(JSON.stringify(eis)).toString(
        'base64'
      );
      fakeEls({ stdout: 'token-3' });
      fakeDiscovery(connectors());

      await ensureLlmGatewayConnectors('/repo', makeLog());

      expect(Object.keys(decodeEndpointsEnv()).sort()).toEqual(
        ['eis-claude-haiku-4-5', CONNECTOR_ID].sort()
      );
    });

    it('reads the supported models from the config of the profile', async () => {
      fakeEls({ stdout: 'token-5' });
      fakeDiscovery(connectors());

      await ensureLlmGatewayConnectors('/repo', makeLog(), 'dev-vault');

      expect(mockedLoadVaultConfig).toHaveBeenCalledWith('/repo', 'dev-vault');
      expect(mockedSpawnSync.mock.calls[0][1]).toContain(
        '--allowed-models=gemini-3.7-flash,gemini-3.8-flash'
      );
    });

    it.each([
      ['no config', undefined],
      ['no models', { llmGateway: { baseUrl: BASE_URL } }],
      ['no base URL', { llmGateway: { models: ALLOWED } }],
      ['an empty list', { llmGateway: { baseUrl: BASE_URL, models: [] } }],
    ])('says what to set when the profile has %s, and does not sign in', async (_name, config) => {
      mockedLoadVaultConfig.mockReturnValue(
        config as unknown as ReturnType<typeof loadVaultConfig>
      );

      await expect(ensureLlmGatewayConnectors('/repo', makeLog())).rejects.toThrow(
        /llmGateway\.baseUrl" and "llmGateway\.models/
      );
      expect(mockedSpawn).not.toHaveBeenCalled();
      expect(mockedSpawnSync).not.toHaveBeenCalled();
    });

    it('fails when the gateway lists no models', async () => {
      fakeEls({ stdout: 'token-4' });
      fakeDiscovery({});

      await expect(ensureLlmGatewayConnectors('/repo', makeLog())).rejects.toThrow(
        /No connectors generated/
      );
    });
  });
});
