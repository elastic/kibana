/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EventEmitter } from 'events';
import Fs from 'fs';
import Os from 'os';
import Path from 'path';
import { spawn, spawnSync } from 'child_process';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  ELS_SETUP_DOCS_URL,
  discoverLlmGatewayConnectors,
  ensureLlmGatewayConnectors,
  isLlmGatewayConnectorId,
  readCachedLlmGatewayConnectors,
  resolveLlmGatewayToken,
  stripToken,
  withToken,
  writeCachedLlmGatewayConnectors,
} from './llm_gateway';

jest.mock('child_process');

const mockedSpawn = jest.mocked(spawn);
const mockedSpawnSync = jest.mocked(spawnSync);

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
  let home: string;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.LLM_GATEWAY_TOKEN;
    delete process.env.LLM_GATEWAY_ELS_ENV;
    delete process.env.KIBANA_TESTING_INFERENCE_ENDPOINTS;
    process.env.LLM_GATEWAY_BASE_URL = BASE_URL;

    home = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'kbn-evals-llm-gateway-'));
    jest.spyOn(Os, 'homedir').mockReturnValue(home);
    mockedSpawn.mockReset();
    mockedSpawnSync.mockReset();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
    Fs.rmSync(home, { recursive: true, force: true });
  });

  describe('isLlmGatewayConnectorId', () => {
    it('matches only llm-gateway ids', () => {
      expect(isLlmGatewayConnectorId('llm-gateway-claude-haiku-4-5')).toBe(true);
      expect(isLlmGatewayConnectorId('eis-claude-haiku-4-5')).toBe(false);
    });
  });

  describe('stripToken and withToken', () => {
    it('removes the token from every connector', () => {
      expect(stripToken(connectors('secret'))).toEqual(connectors());
    });

    it('puts the token in every connector', () => {
      expect(withToken(connectors(), 'secret')).toEqual(connectors('secret'));
    });
  });

  describe('connector cache', () => {
    const cachePath = () => Path.join(home, '.elastic', 'llm-gateway-connectors-cache.json');

    it('restores what it wrote, and the file holds no token', () => {
      writeCachedLlmGatewayConnectors(BASE_URL, connectors('secret'));

      expect(readCachedLlmGatewayConnectors(BASE_URL)).toEqual(connectors());
      expect(Fs.readFileSync(cachePath(), 'utf-8')).not.toContain('secret');
      // eslint-disable-next-line no-bitwise
      expect(Fs.statSync(cachePath()).mode & 0o777).toBe(0o600);
    });

    it('is a miss for another base URL', () => {
      writeCachedLlmGatewayConnectors(BASE_URL, connectors());

      expect(readCachedLlmGatewayConnectors('https://llm.uat.example/v1')).toBeUndefined();
    });

    it('is a miss after a day', () => {
      writeCachedLlmGatewayConnectors(BASE_URL, connectors());
      const now = Date.now();
      jest.spyOn(Date, 'now').mockReturnValue(now + 24 * 60 * 60 * 1000 + 1);

      expect(readCachedLlmGatewayConnectors(BASE_URL)).toBeUndefined();
    });

    it('is a miss when there is no file or it is not JSON', () => {
      expect(readCachedLlmGatewayConnectors(BASE_URL)).toBeUndefined();

      Fs.mkdirSync(Path.dirname(cachePath()), { recursive: true });
      Fs.writeFileSync(cachePath(), 'not json');
      expect(readCachedLlmGatewayConnectors(BASE_URL)).toBeUndefined();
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

      expect(discoverLlmGatewayConnectors('/repo', BASE_URL, 'secret')).toEqual(
        connectors('secret')
      );

      const [command, args, options] = mockedSpawnSync.mock.calls[0] as [
        string,
        string[],
        { cwd: string; env: Record<string, string> },
      ];
      expect(command).toBe('node');
      expect(args.join(' ')).not.toContain('secret');
      expect(options.cwd).toBe('/repo');
      expect(options.env).toMatchObject({
        LLM_GATEWAY_BASE_URL: BASE_URL,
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

      expect(() => discoverLlmGatewayConnectors('/repo', BASE_URL, 'secret')).toThrow(
        /401 Unauthorized/
      );
    });
  });

  describe('ensureLlmGatewayConnectors', () => {
    it('discovers, caches without the token, and exports connectors with the token', async () => {
      fakeEls({ stdout: 'token-1' });
      fakeDiscovery(connectors('token-1'));

      await expect(ensureLlmGatewayConnectors('/repo', makeLog())).resolves.toEqual([CONNECTOR_ID]);

      expect(decodeEndpointsEnv()).toEqual(connectors('token-1'));
      expect(readCachedLlmGatewayConnectors(BASE_URL)).toEqual(connectors());
    });

    it('reuses the cached list but signs in again for a fresh token', async () => {
      writeCachedLlmGatewayConnectors(BASE_URL, connectors());
      fakeEls({ stdout: 'token-2' });

      await ensureLlmGatewayConnectors('/repo', makeLog());

      expect(mockedSpawnSync).not.toHaveBeenCalled();
      expect(decodeEndpointsEnv()).toEqual(connectors('token-2'));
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

    it('fails when the gateway lists no models', async () => {
      fakeEls({ stdout: 'token-4' });
      fakeDiscovery({});

      await expect(ensureLlmGatewayConnectors('/repo', makeLog())).rejects.toThrow(
        /No connectors generated/
      );
    });
  });
});
