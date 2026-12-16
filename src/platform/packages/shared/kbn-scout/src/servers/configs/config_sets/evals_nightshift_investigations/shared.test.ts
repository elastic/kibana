/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync, statSync } from 'fs';
import { join } from 'path';
import { parse } from 'yaml';
import { REPO_ROOT } from '@kbn/repo-info';
import type { ScoutServerConfig } from '../../../../types';

// `src/` packages cannot import `@kbn/nightshift-shared` (x-pack), so read the flags from its source
// to fail if one is renamed again without this config set following (see #292333).
const NIGHTSHIFT_SHARED_SOURCE = readFileSync(
  join(REPO_ROOT, 'x-pack/solutions/observability/packages/kbn-nightshift-shared/index.ts'),
  'utf8'
);
const readFlag = (constant: string) =>
  new RegExp(`${constant} =\\s*'([^']+)'`).exec(NIGHTSHIFT_SHARED_SOURCE)?.[1];
const NIGHTSHIFT_ENABLED_FLAG = readFlag('NIGHTSHIFT_ENABLED_FLAG');
const NIGHTSHIFT_ONLINE_EVALS_PAUSED_FLAG = readFlag('NIGHTSHIFT_ONLINE_EVALS_PAUSED_FLAG');

const SANDBOX_KIBANA_CONFIG = join(
  REPO_ROOT,
  'x-pack/solutions/observability/packages/kbn-evals-suite-nightshift-investigations/scout/kibana.sandbox.yml'
);

const SANDBOX_ENV = {
  SANDBOX_KIBANA_CONFIG,
  SANDBOX_API_KEY: 'test-sandbox-key',
  SANDBOX_CLIENT_CERT_PATH: '',
  SANDBOX_CLIENT_KEY_PATH: '',
  SANDBOX_CA_CERT_PATH: '',
};

const getConfigPaths = (args: string[]) =>
  args.filter((arg) => arg.startsWith('--config=')).map((arg) => arg.slice('--config='.length));

const loadServers = (modulePath: string, env: Record<string, string>): ScoutServerConfig => {
  let servers: ScoutServerConfig | undefined;
  jest.isolateModules(() => {
    Object.assign(process.env, env);
    ({ servers } = jest.requireActual(modulePath));
  });
  if (!servers) throw new Error(`${modulePath} failed to load`);
  return servers;
};

describe.each([
  {
    arch: 'stateful',
    configPath: './stateful/classic.stateful.config',
    tracingPath: '../evals_tracing/stateful/classic.stateful.config',
  },
  {
    arch: 'serverless',
    configPath: './serverless/observability_complete.serverless.config',
    tracingPath: '../evals_tracing/serverless/observability_complete.serverless.config',
  },
])('evals_nightshift_investigations config set ($arch)', ({ arch, configPath, tracingPath }) => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.NIGHTSHIFT_DATASETS;
    delete process.env.NIGHTSHIFT_CONNECTORS_KIBANA_CONFIG;
    delete process.env.NIGHTSHIFT_DECISION_TREES;
    delete process.env.NIGHTSHIFT_KNOWLEDGE;
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('SANDBOX_')) delete process.env[key];
    }
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it(`runs on the ${arch} evals_tracing config`, () => {
    const servers = loadServers(configPath, SANDBOX_ENV);
    expect(servers.serverless ?? false).toBe(arch === 'serverless');
    if (arch === 'serverless') {
      expect(servers.kbnTestServer.serverArgs).toContain('--serverless=oblt');
    }
  });

  // The config set must ignore NIGHTSHIFT_DATASETS: Scout is reused when only the selection changes.
  it.each([undefined, 'wiki-optimize', 'trace-only', 'all'])(
    'starts plain evals_tracing without the sandbox Kibana config (NIGHTSHIFT_DATASETS=%s)',
    (selection) => {
      const servers = loadServers(configPath, {
        SANDBOX_API_KEY: 'key',
        ...(selection ? { NIGHTSHIFT_DATASETS: selection } : {}),
      });
      const tracing = loadServers(tracingPath, {});
      const configPaths = getConfigPaths(servers.kbnTestServer.serverArgs);
      expect(configPaths).toHaveLength(1);
      expect(configPaths[0]).toMatch(/kibana\.tracing\.yml$/);
      expect(servers.kbnTestServer.serverArgs).toEqual([
        ...tracing.kbnTestServer.serverArgs.filter(
          (arg: string) => !arg.startsWith('--telemetry.tracing.exporters=')
        ),
        `--config=${configPaths[0]}`,
      ]);
    }
  );

  it('enables the investigation engine and loads a resolved sandbox config with SANDBOX_KIBANA_CONFIG', () => {
    const args = loadServers(configPath, SANDBOX_ENV).kbnTestServer.serverArgs;

    expect(NIGHTSHIFT_ENABLED_FLAG).toBeTruthy();
    expect(args).toContain(`--feature_flags.overrides.${NIGHTSHIFT_ENABLED_FLAG}=true`);
    expect(args).toContain('--xpack.nightshift_investigations.enabled=true');
    expect(args).toContain('--xpack.security.serviceAccounts.enabled=true');
    expect(args).toContain('--xpack.evals.enabled=true');
    expect(args).toContain('--xpack.evals.mode=full');
    const configPaths = getConfigPaths(args);
    expect(configPaths).toHaveLength(2);
    expect(configPaths[0]).toMatch(/kibana\.tracing\.yml$/);
    expect(configPaths[1]).toMatch(/kibana\.sandbox\.yml$/);
    expect(statSync(configPaths[1]).mode % 0o1000).toBe(0o600);
    const sandboxYaml = readFileSync(configPaths[1], 'utf8');
    expect(sandboxYaml).not.toContain('${');
    expect(parse(sandboxYaml)).toEqual({
      'xpack.sandbox': {
        enabled: true,
        host: 'localhost',
        port: '9090',
        api_key: 'test-sandbox-key',
        ssl: {
          certificate: '',
          key: '',
          certificate_authorities: '',
        },
      },
    });
    expect(args.join(' ')).not.toContain('test-sandbox-key');
    expect(args.some((arg: string) => arg.includes('xpack.sandbox'))).toBe(false);
  });

  it('pauses online evals, so investigations are judged only by the suite', () => {
    const args = loadServers(configPath, SANDBOX_ENV).kbnTestServer.serverArgs;

    expect(NIGHTSHIFT_ONLINE_EVALS_PAUSED_FLAG).toBeTruthy();
    expect(args).toContain(`--feature_flags.overrides.${NIGHTSHIFT_ONLINE_EVALS_PAUSED_FLAG}=true`);
  });

  it('fails fast when SANDBOX_KIBANA_CONFIG points at a missing file', () => {
    expect(() =>
      loadServers(configPath, { SANDBOX_KIBANA_CONFIG: '/does/not/exist/kibana.sandbox.yml' })
    ).toThrow(
      'SANDBOX_KIBANA_CONFIG references a missing file: /does/not/exist/kibana.sandbox.yml'
    );
  });

  it('reserves capacity for sixteen investigations and five background tasks', () => {
    const servers = loadServers(configPath, SANDBOX_ENV);
    expect(servers.kbnTestServer.serverArgs).toContain('--xpack.task_manager.capacity=21');
  });

  it('resolves the optional connector set YAML and tracing exporter headers into private temp files', () => {
    const connectorsConfig = join(SANDBOX_KIBANA_CONFIG, '../connector_sets/default.yml');
    const exporters = JSON.stringify([
      {
        http: {
          url: 'https://traces.example.com',
          headers: { Authorization: 'ApiKey trace-test-key' },
        },
      },
    ]);
    const servers = loadServers(configPath, {
      ...SANDBOX_ENV,
      NIGHTSHIFT_CONNECTORS_KIBANA_CONFIG: connectorsConfig,
      NIGHTSHIFT_ES_URL: 'https://es.example.com',
      NIGHTSHIFT_ES_API_KEY: 'es-test-key',
      TRACING_EXPORTERS: exporters,
    });
    const configPaths = getConfigPaths(servers.kbnTestServer.serverArgs);
    expect(configPaths).toHaveLength(3);
    expect(configPaths[0]).toMatch(/kibana\.tracing\.yml$/);
    expect(configPaths[1]).toMatch(/kibana\.sandbox\.yml$/);
    expect(configPaths[2]).toMatch(/default\.yml$/);
    expect(servers.kbnTestServer.serverArgs.join(' ')).not.toContain('trace-test-key');
    expect(servers.kbnTestServer.serverArgs.join(' ')).not.toContain('es-test-key');
    for (const filePath of configPaths) {
      expect(statSync(filePath).mode % 0o1000).toBe(0o600);
      expect(readFileSync(filePath, 'utf8')).not.toContain('${');
    }
    expect(parse(readFileSync(configPaths[0], 'utf8'))).toEqual({
      'telemetry.tracing.exporters': exporters,
    });
    expect(parse(readFileSync(configPaths[2], 'utf8'))).toEqual({
      'xpack.actions.preconfigured.elasticsearch': {
        name: 'elasticsearch',
        actionTypeId: '.elasticsearch',
        config: { url: 'https://es.example.com', selectedActions: ['_test'] },
        secrets: { authType: 'api_key_header', Authorization: 'ApiKey es-test-key' },
      },
    });
  });

  it('keeps exporter headers out of sandbox-less process arguments and deterministic across loads', () => {
    const exporters = JSON.stringify([
      { http: { url: 'https://traces.example.com', headers: { Authorization: 'tracing-key' } } },
    ]);
    const first = loadServers(configPath, { TRACING_EXPORTERS: exporters });
    const second = loadServers(configPath, { TRACING_EXPORTERS: exporters });
    expect(first.kbnTestServer.serverArgs.join(' ')).not.toContain('tracing-key');
    expect(first.kbnTestServer.serverArgs).toEqual(second.kbnTestServer.serverArgs);
    const configPaths = getConfigPaths(first.kbnTestServer.serverArgs);
    expect(configPaths).toHaveLength(1);
    expect(parse(readFileSync(configPaths[0], 'utf8'))).toEqual({
      'telemetry.tracing.exporters': exporters,
    });
  });

  const knowledgeArgsFor = (env: Record<string, string> = {}) =>
    loadServers(configPath, { ...SANDBOX_ENV, ...env }).kbnTestServer.serverArgs.filter(
      (arg: string) =>
        /nightshift_investigations\.(wiki|memory|decision_trees|learning)\./.test(arg)
    );

  // Decision trees default on and do not require Wiki, so leaving their flag out would turn them on.
  it('keeps every knowledge system off without NIGHTSHIFT_KNOWLEDGE', () => {
    expect(knowledgeArgsFor({ NIGHTSHIFT_DATASETS: 'reinforcement' })).toEqual([
      '--xpack.nightshift_investigations.wiki.enabled=false',
      '--xpack.nightshift_investigations.memory.enabled=false',
      '--xpack.nightshift_investigations.decision_trees.enabled=false',
    ]);
  });

  it('turns on only the selected knowledge systems and freezes learning', () => {
    expect(knowledgeArgsFor({ NIGHTSHIFT_KNOWLEDGE: 'memory' })).toEqual([
      '--xpack.nightshift_investigations.wiki.enabled=false',
      '--xpack.nightshift_investigations.memory.enabled=true',
      '--xpack.nightshift_investigations.decision_trees.enabled=false',
      '--xpack.nightshift_investigations.learning.enabled=false',
    ]);
  });

  it('runs decision trees without Wiki', () => {
    expect(knowledgeArgsFor({ NIGHTSHIFT_KNOWLEDGE: 'decision-trees' })).toEqual([
      '--xpack.nightshift_investigations.wiki.enabled=false',
      '--xpack.nightshift_investigations.memory.enabled=false',
      '--xpack.nightshift_investigations.decision_trees.enabled=true',
      '--xpack.nightshift_investigations.learning.enabled=false',
    ]);
  });

  // The live reinforcement mode waits on the post-run hook, which learning gates.
  it('enables decision trees and keeps learning on when the reinforcement hook exported NIGHTSHIFT_DECISION_TREES', () => {
    expect(knowledgeArgsFor({ NIGHTSHIFT_DECISION_TREES: 'true' })).toEqual([
      '--xpack.nightshift_investigations.wiki.enabled=false',
      '--xpack.nightshift_investigations.memory.enabled=false',
      '--xpack.nightshift_investigations.decision_trees.enabled=true',
    ]);
  });

  it('fails fast when the connector set YAML is missing', () => {
    expect(() =>
      loadServers(configPath, {
        ...SANDBOX_ENV,
        NIGHTSHIFT_CONNECTORS_KIBANA_CONFIG: '/missing.yml',
      })
    ).toThrow('NIGHTSHIFT_CONNECTORS_KIBANA_CONFIG references a missing file');
  });
});
