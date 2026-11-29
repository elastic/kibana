/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import http from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { getBaseMappings } from '@kbn/core-saved-objects-utils-server';
import { kibanaPackageJson } from '@kbn/repo-info';
import { Keystore } from '../keystore/lib/keystore';
import { runMigratorPreflightCli } from './cli_migrator_preflight';
import {
  compilePreflightConfigStack,
  loadPreflightConfigs,
  mergeWithReplaceArrays,
  readKeystoreFailClosed,
} from './config_loader';
import { parsePreflightArgv } from './parse_argv';

describe('migrator_preflight config_loader and cli', () => {
  const tempDirs: string[] = [];

  const createWorkspace = () => {
    const root = mkdtempSync(join(tmpdir(), 'kbn-cli-preflight-'));
    tempDirs.push(root);
    const configDir = join(root, 'config');
    const dataDir = join(root, 'data');
    mkdirSync(configDir, { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    return { root, configDir, dataDir };
  };

  afterEach(() => {
    tempDirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  });

  it('compiles config stack in serve.js order including distribution defaults, serverless, and tier overlays', () => {
    const { root, configDir } = createWorkspace();
    const distDefaultsDir = join(root, 'config_defaults');
    mkdirSync(distDefaultsDir, { recursive: true });

    const distDefaults = join(distDefaultsDir, 'kibana.yml');
    const serverlessBase = join(configDir, 'serverless.yml');
    const serverlessSec = join(configDir, 'serverless.security.yml');
    const serverlessSecTier = join(configDir, 'serverless.security.complete.yml');
    const userConfig = join(root, 'user.yml');

    writeFileSync(distDefaults, 'server.name: dist-default\n', 'utf8');
    writeFileSync(serverlessBase, 'monitoring_collection.enabled: false\n', 'utf8');
    writeFileSync(serverlessSec, 'migrations.algorithm: zdt\n', 'utf8');
    writeFileSync(serverlessSecTier, 'xpack.securitySolution.tierFlag: true\n', 'utf8');
    writeFileSync(
      userConfig,
      [
        'serverless: security',
        'xpack.securitySolutionServerless.productTypes:',
        '  - product_tier: complete',
      ].join('\n'),
      'utf8'
    );

    const { configFiles, userConfigFiles } = compilePreflightConfigStack({
      configOverrides: [userConfig],
      extraCliOptions: {},
      repoRoot: root,
      configDir,
      env: {},
    });

    expect(configFiles).toEqual([
      distDefaults,
      serverlessBase,
      serverlessSec,
      userConfig,
      serverlessSecTier,
    ]);
    expect(userConfigFiles).toEqual([userConfig]);
  });

  it('replaces arrays rather than concatenating via mergeWithReplaceArrays', () => {
    const merged = mergeWithReplaceArrays(
      {
        node: { roles: ['ui', 'background_tasks'] },
        elasticsearch: { hosts: ['http://a:9200', 'http://b:9200'] },
      },
      {
        node: { roles: ['migrator'] },
      }
    );

    expect(merged).toEqual({
      node: { roles: ['migrator'] },
      elasticsearch: { hosts: ['http://a:9200', 'http://b:9200'] },
    });
  });

  it('loads unencrypted keystore with keystore-last precedence overriding CLI flags and preserves raw user OTLP config', async () => {
    const { root, configDir, dataDir } = createWorkspace();
    const serverlessYml = join(configDir, 'serverless.yml');
    const serverlessEsYml = join(configDir, 'serverless.es.yml');
    const userYml = join(root, 'kibana.user.yml');
    const keystorePath = join(configDir, 'kibana.keystore');

    writeFileSync(
      serverlessYml,
      ['monitoring_collection.enabled: false', 'migrations.algorithm: zdt'].join('\n'),
      'utf8'
    );
    writeFileSync(serverlessEsYml, 'plugins.allowlistPluginGroups: [platform, search]\n', 'utf8');
    writeFileSync(
      userYml,
      [
        'serverless: es',
        'node.roles: ["ui"]',
        'elasticsearch.hosts: ["http://${TEST_ES_HOST:default}:9200", "http://${UNSET_HOST:backup}:9200"]',
        'elastic.apm.serviceName: kibana-user',
      ].join('\n'),
      'utf8'
    );

    const ks = new Keystore(keystorePath, '');
    ks.add('elasticsearch.serviceAccountToken', 'keystore-wins-token');
    ks.save();

    const parsed = parsePreflightArgv([
      'node',
      'dist.js',
      '-c',
      userYml,
      '--node.roles=["migrator"]',
      '--elasticsearch.serviceAccountToken=cli-loses-token',
      '--monitoring_collection.opentelemetry.metrics.otlp.url=http://otel:4317',
    ]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const loadedResult = await loadPreflightConfigs(parsed.parsed, {
      repoRoot: root,
      configDir,
      dataDir,
      keystorePath,
      env: { TEST_ES_HOST: 'env-es' },
    });

    expect(loadedResult.ok).toBe(true);
    if (!loadedResult.ok) return;

    const { config, userRawConfig } = loadedResult.loaded;
    expect(config.node).toEqual({ roles: ['migrator'] });
    expect(config.elasticsearch).toEqual({
      hosts: ['http://env-es:9200', 'http://backup:9200'],
      serviceAccountToken: 'keystore-wins-token',
    });
    expect(config.monitoring_collection).toEqual({
      enabled: false,
      opentelemetry: { metrics: { otlp: { url: 'http://otel:4317' } } },
    });
    expect(userRawConfig.monitoring_collection).toEqual({
      opentelemetry: { metrics: { otlp: { url: 'http://otel:4317' } } },
    });
  });

  it('fails closed immediately via hasPassword() pre-check on password-protected keystore without calling load() or prompting stdin', async () => {
    const { configDir } = createWorkspace();
    const keystorePath = join(configDir, 'kibana.keystore');
    const ks = new Keystore(keystorePath, 'super-secret-keystore-pass');
    ks.add('elasticsearch.password', 'hidden');
    ks.save();

    const loadSpy = jest.spyOn(Keystore.prototype, 'load');
    try {
      const result = await readKeystoreFailClosed(keystorePath);
      expect(result).toMatchObject({ ok: false, reason: 'password_protected_keystore' });
      expect(loadSpy).not.toHaveBeenCalled();
    } finally {
      loadSpy.mockRestore();
    }
  });

  it('applies --serverless=<mode> CLI override consistently to both config stack and finalConfig.serverless', async () => {
    const { root, configDir, dataDir } = createWorkspace();
    writeFileSync(join(configDir, 'serverless.yml'), 'migrations.algorithm: zdt\n', 'utf8');
    writeFileSync(
      join(configDir, 'serverless.es.yml'),
      'plugins.allowlistPluginGroups: [platform, search]\n',
      'utf8'
    );
    writeFileSync(
      join(configDir, 'serverless.oblt.yml'),
      'plugins.allowlistPluginGroups: [platform, observability]\n',
      'utf8'
    );
    const userYml = join(root, 'kibana.user.yml');
    writeFileSync(userYml, 'serverless: oblt\n', 'utf8');

    const parsed = parsePreflightArgv(['node', 'dist.js', '-c', userYml, '--serverless=es']);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const loaded = await loadPreflightConfigs(parsed.parsed, {
      repoRoot: root,
      configDir,
      dataDir,
      env: {},
    });
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    expect(loaded.loaded.configFiles).toEqual([
      join(configDir, 'serverless.yml'),
      join(configDir, 'serverless.es.yml'),
      userYml,
    ]);
    expect(loaded.loaded.config.serverless).toBe('es');
    expect(loaded.loaded.config.plugins).toEqual({
      allowlistPluginGroups: ['platform', 'search'],
    });
  });

  it('runs end-to-end CLI preflight verification returning ok: true for a verified noop', async () => {
    const { root, configDir, dataDir } = createWorkspace();
    const kibanaVersion = kibanaPackageJson.version.split('-')[0];
    const esServer = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url === '/') {
        res.end(JSON.stringify({ cluster_uuid: 'cli-e2e-cluster' }));
        return;
      }
      res.end(
        JSON.stringify({
          '.kibana_001': {
            aliases: { '.kibana': {}, [`.kibana_${kibanaVersion}`]: {} },
            mappings: {
              ...getBaseMappings(),
              _meta: {
                migrationState: { convertingDocuments: false },
                mappingVersions: { config: '10.0.0' },
                docVersions: { config: '10.0.0' },
              },
            },
          },
        })
      );
    });

    await new Promise<void>((resolve) => esServer.listen(0, '127.0.0.1', () => resolve()));
    const { port } = esServer.address() as AddressInfo;

    const userYml = join(root, 'user.yml');
    const manifestPath = join(root, 'migrator_manifest.json');
    writeFileSync(
      userYml,
      [
        'serverless: es',
        'node.roles: ["migrator"]',
        'migrations.algorithm: zdt',
        'monitoring_collection.enabled: false',
      ].join('\n'),
      'utf8'
    );
    writeFileSync(
      manifestPath,
      JSON.stringify({
        schemaVersion: 1,
        kibanaVersion,
        commitSha: '1234567890abcdef1234567890abcdef12345678',
        baseRootMappings: getBaseMappings(),
        removedTypes: [],
        wipTypes: [],
        conditionalPredicates: [],
        appliedEnablementAliases: [],
        deprecatedEnablementAliases: [],
        plugins: {},
        indices: {
          '.kibana': [{ name: 'config', latestModelVersion: 0, pluginId: 'core' }],
        },
      }),
      'utf8'
    );

    const stdout: string[] = [];
    try {
      const result = await runMigratorPreflightCli(
        ['node', 'dist.js', '-c', userYml, '-e', `http://127.0.0.1:${port}`],
        {
          repoRoot: root,
          configDir,
          dataDir,
          manifestPath,
          env: {},
          writeStdout: (line) => stdout.push(line),
        }
      );

      expect(result.ok).toBe(true);
      expect(stdout.some((line) => line.includes('Completed all migrations in'))).toBe(true);
    } finally {
      await new Promise<void>((resolve) => esServer.close(() => resolve()));
    }
  });
});
