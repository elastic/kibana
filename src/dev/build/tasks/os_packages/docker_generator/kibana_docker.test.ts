/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { spawnSync } from 'child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { delimiter, join, resolve } from 'path';

const KIBANA_EXEC = 'exec /usr/share/kibana/bin/kibana ';
const DEFAULT_ARGS = ['--ops.cGroupOverrides.cpuPath=/', '--ops.cGroupOverrides.cpuAcctPath=/'];

describe('kibana-docker', () => {
  let tempDir: string;
  let scriptPath: string;

  beforeAll(() => {
    const script = readFileSync(resolve(__dirname, 'resources/base/bin/kibana-docker'), 'utf8');
    expect(script).toContain(KIBANA_EXEC);

    tempDir = mkdtempSync(join(tmpdir(), 'kibana-docker-test-'));
    scriptPath = join(tempDir, 'kibana-docker');
    // Print the arguments Kibana would get instead of starting it.
    writeFileSync(scriptPath, script.replace(KIBANA_EXEC, `exec printf '%s\\0' `));
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  const spawnScript = (
    env: Record<string, string>,
    args: readonly string[] = [],
    path: string = process.env.PATH ?? ''
  ) => spawnSync('bash', [scriptPath, ...args], { encoding: 'utf8', env: { PATH: path, ...env } });

  const run = (env: Record<string, string>, args: readonly string[] = []) => {
    const { status, stdout, stderr } = spawnScript(env, args);
    expect(status).toBe(0);

    const argv = stdout.split('\0').slice(0, -1);
    expect(argv.slice(0, DEFAULT_ARGS.length)).toEqual(DEFAULT_ARGS);

    return { args: argv.slice(DEFAULT_ARGS.length), stderr };
  };

  it('passes upper-case values with spaces as a single argument', () => {
    const { args } = run({ XPACK_SECURITY_LOGINASSISTANCEMESSAGE: 'Contact your admin' });

    expect(args).toEqual(['--xpack.security.loginAssistanceMessage=Contact your admin']);
  });

  it('shields values that look like a shorthand flag, keeping digits as numbers', () => {
    const { args } = run({
      KBN_DOCKER_DOTTED_SETTINGS: 'true',
      XPACK_SECURITY_LOGINASSISTANCEMESSAGE: '-x',
      'xpack.fleet.outputs.0.config.max_retries': '-1',
      'server.name': '-xy',
    });

    expect(args).toEqual([
      '--xpack.security.loginAssistanceMessage="-x"',
      '--server.name=-xy',
      '--xpack.fleet.outputs.0.config.max_retries= -1',
    ]);
  });

  it('fails when the flag is true and env does not support -0', () => {
    const binDir = join(tempDir, 'env-without-0');
    mkdirSync(binDir);
    writeFileSync(join(binDir, 'env'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });

    const { status, stdout, stderr } = spawnScript(
      { KBN_DOCKER_DOTTED_SETTINGS: 'true' },
      [],
      `${binDir}${delimiter}${process.env.PATH ?? ''}`
    );

    expect(status).toBe(1);
    expect(stdout).toBe('');
    expect(stderr).toContain(
      'KBN_DOCKER_DOTTED_SETTINGS=true needs an env command that supports -0'
    );
  });

  it.each([undefined, 'false'])('ignores dotted variables when the flag is %s', (flag) => {
    const { args } = run({
      ...(flag === undefined ? {} : { KBN_DOCKER_DOTTED_SETTINGS: flag }),
      SERVER_PORT: '5602',
      'xpack.security.authc.providers.saml.saml1.order': '0',
    });

    expect(args).toEqual(['--server.port=5602']);
  });

  it('passes dotted variables through when the flag is true', () => {
    const { args, stderr } = run({
      KBN_DOCKER_DOTTED_SETTINGS: 'true',
      'xpack.security.authc.providers.saml.My-Provider_2.description': 'Log in with Okta',
      'server.customResponseHeaders.X-Frame-Options': 'DENY',
      'Foo.bar': 'ignored',
      '.hidden': 'ignored',
      no_dot: 'ignored',
      'empty.value': '',
    });

    expect(args.sort()).toEqual([
      '--server.customResponseHeaders.X-Frame-Options=DENY',
      '--xpack.security.authc.providers.saml.My-Provider_2.description=Log in with Okta',
    ]);
    expect(stderr).toBe('');
  });

  it('lets dotted variables win over the upper-case form, with a warning', () => {
    const { args, stderr } = run({
      KBN_DOCKER_DOTTED_SETTINGS: 'true',
      SERVER_PORT: '5602',
      'server.port': '5603',
      XPACK_SECURITY_SESSION_IDLETIMEOUT: '1h',
      'xpack.security.session': '{"lifespan":"1d"}',
    });

    expect(args.indexOf('--server.port=5603')).toBeGreaterThan(args.indexOf('--server.port=5602'));
    expect(args.indexOf('--xpack.security.session={"lifespan":"1d"}')).toBeGreaterThan(
      args.indexOf('--xpack.security.session.idleTimeout=1h')
    );
    expect(stderr).toContain('kibana-docker: server.port overrides SERVER_PORT\n');
    expect(stderr).toContain(
      'kibana-docker: xpack.security.session overrides XPACK_SECURITY_SESSION_IDLETIMEOUT\n'
    );
  });

  it('puts dotted parents before their children', () => {
    const { args } = run({
      KBN_DOCKER_DOTTED_SETTINGS: 'true',
      'server.customResponseHeaders.X-Team': 'a',
      'server.customResponseHeaders': '{"X-Other":"b"}',
    });

    expect(args).toEqual([
      '--server.customResponseHeaders={"X-Other":"b"}',
      '--server.customResponseHeaders.X-Team=a',
    ]);
  });

  it('passes container arguments last', () => {
    const { args } = run({ SERVER_PORT: '5602' }, ['--server.port=5604']);

    expect(args).toEqual(['--server.port=5602', '--server.port=5604']);
  });
});
