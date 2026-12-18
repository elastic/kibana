/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { spawnSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { REPO_ROOT } from '@kbn/repo-info';

describe('cli serverless environment variable expansion', () => {
  let tempDir: string;
  let configPath: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'kbn-cli-serverless-env-'));
    configPath = join(tempDir, 'kibana.yml');
    writeFileSync(
      configPath,
      [
        'logging:',
        '  root:',
        '    level: fatal',
        '    appenders: [console-json]',
        '  appenders:',
        '    console-json:',
        '      type: console',
        '      layout:',
        '        type: json',
        'server.name: "literal-${KBN_UNSET_SERVERLESS_TEST_VAR}"',
        'unknown.key: 1',
      ].join('\n'),
      'utf8'
    );
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it(
    'skips env var expansion across apm, cli, and bootstrap when --serverless=es is passed',
    () => {
      const { error, status, stdout, stderr } = spawnSync(
        process.execPath,
        ['scripts/kibana', '--serverless=es', '--config', configPath, '--migrations.skip=true'],
        {
          cwd: REPO_ROOT,
          env: {
            ...process.env,
            DISABLE_SWC_REGISTER_CACHE: '1',
          },
        }
      );

      expect(error).toBe(undefined);
      const stdoutText = stdout.toString('utf8');
      const stderrText = stderr.toString('utf8');
      expect(stderrText).not.toContain('Unknown environment variable');
      expect(stdoutText).not.toContain('Unknown environment variable');

      const fatalLogEntries = stdoutText
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { message?: string; log?: { level?: string } })
        .filter((entry) => entry.log?.level === 'FATAL');

      expect(fatalLogEntries).toHaveLength(1);
      expect(fatalLogEntries[0].message).toContain('Unknown configuration key(s): "unknown.key"');
      expect(status).toBe(64);
    },
    120 * 1000
  );

  it(
    'skips env var expansion across apm, cli, and bootstrap when serverless is set in kibana.yml without a CLI flag',
    () => {
      const yamlServerlessConfigPath = join(tempDir, 'serverless_kibana.yml');
      writeFileSync(
        yamlServerlessConfigPath,
        [
          'serverless: es',
          'logging:',
          '  root:',
          '    level: fatal',
          '    appenders: [console-json]',
          '  appenders:',
          '    console-json:',
          '      type: console',
          '      layout:',
          '        type: json',
          'server.name: "literal-${KBN_UNSET_SERVERLESS_TEST_VAR}"',
          'unknown.key: 1',
        ].join('\n'),
        'utf8'
      );

      const { error, status, stdout, stderr } = spawnSync(
        process.execPath,
        ['scripts/kibana', '--config', yamlServerlessConfigPath, '--migrations.skip=true'],
        {
          cwd: REPO_ROOT,
          env: {
            ...process.env,
            DISABLE_SWC_REGISTER_CACHE: '1',
          },
        }
      );

      expect(error).toBe(undefined);
      const stdoutText = stdout.toString('utf8');
      const stderrText = stderr.toString('utf8');
      expect(stderrText).not.toContain('Unknown environment variable');
      expect(stdoutText).not.toContain('Unknown environment variable');

      const fatalLogEntries = stdoutText
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { message?: string; log?: { level?: string } })
        .filter((entry) => entry.log?.level === 'FATAL');

      expect(fatalLogEntries).toHaveLength(1);
      expect(fatalLogEntries[0].message).toContain('Unknown configuration key(s): "unknown.key"');
      expect(status).toBe(64);
    },
    120 * 1000
  );

  it(
    'still fails fast on unset env vars in self-managed mode',
    () => {
      const { error, status, stderr } = spawnSync(
        process.execPath,
        ['scripts/kibana', '--config', configPath, '--migrations.skip=true'],
        {
          cwd: REPO_ROOT,
          env: {
            ...process.env,
            DISABLE_SWC_REGISTER_CACHE: '1',
          },
        }
      );

      expect(error).toBe(undefined);
      expect(stderr.toString('utf8')).toContain(
        'Unknown environment variable referenced in config : KBN_UNSET_SERVERLESS_TEST_VAR'
      );
      expect(status).toBe(1);
    },
    120 * 1000
  );
});
