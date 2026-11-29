/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { resolve } from 'path';
import { parsePreflightArgv } from './parse_argv';

describe('parsePreflightArgv', () => {
  it('parses implicit and explicit serve flags, repeatable -c, and unknown --key=value options', () => {
    const result = parsePreflightArgv(
      [
        'node',
        'dist.js',
        'serve',
        '-e',
        'http://es1:9200,http://es2:9200',
        '-c',
        'first.yml',
        '--config=second.yml',
        '-p',
        '5601',
        '-H',
        '0.0.0.0',
        '-l',
        '/tmp/kibana.log',
        '-Q',
        '--allow-root',
        '--optimize',
        '--serverless',
        'es',
        '--ops.cGroupOverrides.cpuPath=/',
        '--ops.cGroupOverrides.cpuAcctPath=/',
        '--node.roles=["migrator"]',
        '--migrations.algorithm',
        'zdt',
        '--env.name=production',
      ],
      '/workspace'
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.parsed.flags).toEqual({
      elasticsearch: 'http://es1:9200,http://es2:9200',
      config: [resolve('/workspace', 'first.yml'), resolve('/workspace', 'second.yml')],
      port: 5601,
      host: '0.0.0.0',
      logFile: '/tmp/kibana.log',
      silent: true,
      verbose: false,
      allowRoot: true,
      optimize: true,
    });

    expect(result.parsed.extraCliOptions).toEqual({
      serverless: 'es',
      ops: { cGroupOverrides: { cpuPath: '/', cpuAcctPath: '/' } },
      node: { roles: ['migrator'] },
      migrations: { algorithm: 'zdt' },
    });
  });

  it('parses implicit serve with --serverless=<mode> into extraCliOptions matching distributable serve.js', () => {
    const result = parsePreflightArgv([
      'node',
      'dist.js',
      '--serverless=oblt',
      '--verbose',
      '--telemetry.metrics.enabled=true',
    ]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.parsed.flags.verbose).toBe(true);
    expect(result.parsed.extraCliOptions).toEqual({
      serverless: 'oblt',
      telemetry: { metrics: { enabled: true } },
    });
  });

  it.each([
    ['profiler subcommand', ['node', 'dist.js', 'profiler'], 'unsupported_subcommand'],
    ['help subcommand', ['node', 'dist.js', 'help', 'serve'], 'unsupported_subcommand'],
    ['arbitrary positional arg', ['node', 'dist.js', 'status'], 'unsupported_subcommand'],
    ['-h flag', ['node', 'dist.js', '-h'], 'help_or_version_flag'],
    ['--help flag', ['node', 'dist.js', '--help'], 'help_or_version_flag'],
    ['-V flag', ['node', 'dist.js', '-V'], 'help_or_version_flag'],
    ['--version flag', ['node', 'dist.js', '--version'], 'help_or_version_flag'],
    ['--plugin-path', ['node', 'dist.js', '--plugin-path', '/tmp/p'], 'disallowed_cli_flag'],
    ['--plugin-path=...', ['node', 'dist.js', '--plugin-path=/tmp/p'], 'disallowed_cli_flag'],
    ['--oss', ['node', 'dist.js', '--oss'], 'disallowed_cli_flag'],
    ['--run-examples', ['node', 'dist.js', '--run-examples'], 'disallowed_cli_flag'],
    ['--dev', ['node', 'dist.js', '--dev'], 'disallowed_cli_flag'],
    ['unknown shorthand -x', ['node', 'dist.js', '-x'], 'unknown_shorthand_flag'],
    [
      'missing value for unknown option',
      ['node', 'dist.js', '--node.roles'],
      'missing_cli_option_value',
    ],
    [
      'bare --serverless without value',
      ['node', 'dist.js', '--serverless'],
      'missing_cli_option_value',
    ],
    [
      'bare --serverless followed by another flag',
      ['node', 'dist.js', '--serverless', '--verbose'],
      'ambiguous_cli_option_value',
    ],
    [
      'unknown valueless flag followed by fail-closed --migrations.skip=true',
      ['node', 'dist.js', '--foo', '--migrations.skip=true'],
      'ambiguous_cli_option_value',
    ],
    [
      'unknown valueless flag followed by fail-closed --xpack.spaces.enabled=false',
      ['node', 'dist.js', '--foo', '--xpack.spaces.enabled=false'],
      'ambiguous_cli_option_value',
    ],
    [
      'named option followed by another flag',
      ['node', 'dist.js', '-e', '--migrations.skip=true'],
      'ambiguous_cli_option_value',
    ],
    [
      'unsafe prototype path',
      ['node', 'dist.js', '--__proto__.polluted=true'],
      'unsafe_cli_option_path',
    ],
    ['invalid port', ['node', 'dist.js', '-p', 'notaport'], 'invalid_cli_port'],
  ])('fails closed on %s', (_label, argv, expectedReason) => {
    expect(parsePreflightArgv(argv)).toMatchObject({ ok: false, reason: expectedReason });
  });
});
