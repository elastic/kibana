/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import Path from 'path';
import { getConfigFromFiles } from '@kbn/config';

const HOOK = Path.join(__dirname, 'scout_hook.sh');
const PEM_DIR = mkdtempSync(Path.join(tmpdir(), 'scout-hook-pem-'));
const CERT = Path.join(PEM_DIR, 'client.crt');
const KEY = Path.join(PEM_DIR, 'client.key');
const CA = Path.join(PEM_DIR, 'ca.crt');
const SHELL_KEY = Path.join(PEM_DIR, 'shell.key');
writeFileSync(CERT, '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----');
writeFileSync(KEY, 'KEY', { mode: 0o600 });
writeFileSync(SHELL_KEY, 'SHELL_KEY', { mode: 0o600 });
writeFileSync(CA, 'CA');

const runHook = (config: unknown, env: Record<string, string> = {}) => {
  const baseEnv = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !name.startsWith('SANDBOX_') &&
        !name.startsWith('NIGHTSHIFT_') &&
        !name.startsWith('EVAL_SHARD_') &&
        name !== 'KBN_EVALS_CONFIG_B64'
    )
  );
  const result = spawnSync('bash', [HOOK], {
    input: typeof config === 'string' ? config : JSON.stringify(config),
    env: { ...baseEnv, ...env },
    encoding: 'utf8',
  });
  return {
    status: result.status,
    stderr: result.stderr,
    output: result.status === 0 ? JSON.parse(result.stdout) : undefined,
  };
};

const SANDBOX = { url: 'https://sandbox.example.com:9443', apiKey: 'key' };
const MTLS = {
  SANDBOX_CLIENT_CERT_PATH: CERT,
  SANDBOX_CLIENT_KEY_PATH: KEY,
  SANDBOX_CA_CERT_PATH: CA,
};

describe('nightshift-investigations scout hook', () => {
  afterAll(() => {
    rmSync(PEM_DIR, { recursive: true, force: true });
  });

  it('adds nothing without sandbox credentials, so Scout starts plain evals_tracing', () => {
    expect(runHook({})).toEqual({ status: 0, stderr: '', output: {} });
    expect(runHook('')).toEqual({ status: 0, stderr: '', output: {} });
  });

  it('maps the sandbox block to SANDBOX_* and points the config set at kibana.sandbox.yml', () => {
    const { output } = runHook({ sandbox: SANDBOX });
    expect(output).toEqual({
      env: {
        SANDBOX_API_HOST: 'sandbox.example.com',
        SANDBOX_API_PORT: '9443',
        SANDBOX_API_KEY: 'key',
        SANDBOX_CLIENT_CERT_PATH: '',
        SANDBOX_CLIENT_KEY_PATH: '',
        SANDBOX_CA_CERT_PATH: '',
        SANDBOX_KIBANA_CONFIG: Path.join(__dirname, 'kibana.sandbox.yml'),
      },
    });
  });

  it.each([
    ['https://sandbox.example.com', 'sandbox.example.com', '443'],
    ['https://sandbox.example.com/', 'sandbox.example.com', '443'],
    ['http://sandbox.example.com', 'sandbox.example.com', '80'],
    ['sandbox.example.com:9090', 'sandbox.example.com', '9090'],
  ])('splits sandbox.url %s into host and port', (url, host, port) => {
    expect(runHook({ sandbox: { apiKey: 'key', url } }).output.env).toMatchObject({
      SANDBOX_API_HOST: host,
      SANDBOX_API_PORT: port,
    });
  });

  it('rejects a sandbox.url without a host or with a non-numeric port', () => {
    for (const url of ['https://', 'https://sandbox.example.com:abc']) {
      const { status, stderr } = runHook({ sandbox: { apiKey: 'key', url } });
      expect(status).toBe(1);
      expect(stderr).toContain('sandbox.url must look like https://host[:port]');
    }
  });

  it('ignores profile host and port', () => {
    const { output } = runHook({
      sandbox: { apiKey: 'key', host: 'legacy.example.com', port: 9090 },
    });
    expect(output.env).not.toHaveProperty('SANDBOX_API_HOST');
    expect(output.env).not.toHaveProperty('SANDBOX_API_PORT');
  });

  it("prefers the profile's url over a shell SANDBOX_API_URL", () => {
    const shell = { SANDBOX_API_URL: 'https://localhost:9090' };
    expect(runHook({ sandbox: SANDBOX }, shell).output.env).toMatchObject({
      SANDBOX_API_HOST: 'sandbox.example.com',
      SANDBOX_API_PORT: '9443',
    });
    expect(runHook({ sandbox: { apiKey: 'key' } }, shell).output.env).toMatchObject({
      SANDBOX_API_HOST: 'localhost',
      SANDBOX_API_PORT: '9090',
    });
  });

  it('leaves host and port unset so kibana.sandbox.yml defaults them', () => {
    const { output } = runHook({ sandbox: { apiKey: 'key' } });
    expect(output.env).not.toHaveProperty('SANDBOX_API_HOST');
    expect(output.env).not.toHaveProperty('SANDBOX_API_PORT');
  });

  it('reads mTLS file paths from the profile sandbox.ssl block', () => {
    const { output } = runHook({
      sandbox: { ...SANDBOX, ssl: { certificate: CERT, key: KEY, certificateAuthorities: CA } },
    });
    expect(output.env).toMatchObject(MTLS);
  });

  it('ignores PEM contents in an older sandbox.ssl block', () => {
    // Kibana reads certificates from file paths now; configs still carrying PEM contents must not
    // be mistaken for paths, so the shared sandbox runs on the API key alone.
    const { status, output } = runHook({
      sandbox: {
        ...SANDBOX,
        ssl: {
          certificate: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----',
          key: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
        },
      },
    });
    expect(status).toBe(0);
    expect(output.env).toMatchObject({
      SANDBOX_CLIENT_CERT_PATH: '',
      SANDBOX_CLIENT_KEY_PATH: '',
      SANDBOX_CA_CERT_PATH: '',
    });
  });

  it('reads optional mTLS file paths from the shell', () => {
    expect(runHook({ sandbox: SANDBOX }, MTLS).output.env).toMatchObject(MTLS);
  });

  it('exports an empty CA when the sandbox has no private CA, since kibana.sandbox.yml needs it', () => {
    const { SANDBOX_CA_CERT_PATH, ...mtls } = MTLS;
    expect(runHook({ sandbox: SANDBOX }, mtls).output.env.SANDBOX_CA_CERT_PATH).toBe('');
  });

  it('falls back to SANDBOX_* exported in the shell, with the config taking precedence', () => {
    const shell = {
      SANDBOX_API_KEY: 'shell-key',
      SANDBOX_CLIENT_CERT_PATH: CERT,
      SANDBOX_CLIENT_KEY_PATH: SHELL_KEY,
    };
    expect(runHook({}, shell).output.env).toMatchObject(shell);
    expect(runHook({ sandbox: SANDBOX }, shell).output.env).toMatchObject({
      SANDBOX_API_KEY: 'key',
      SANDBOX_CLIENT_KEY_PATH: SHELL_KEY,
    });
  });

  it('rejects PEM file paths that cannot be read', () => {
    const { status, stderr } = runHook(
      { sandbox: SANDBOX },
      { ...MTLS, SANDBOX_CLIENT_KEY_PATH: '/missing/key' }
    );
    expect(status).toBe(1);
    expect(stderr).toContain('cannot read sandbox PEM file /missing/key');
    expect(runHook({ sandbox: SANDBOX }, { ...MTLS, SANDBOX_CA_CERT_PATH: '/no/ca' }).status).toBe(
      1
    );
  });

  it('treats REPLACE_ME placeholders as unset', () => {
    expect(runHook({ sandbox: { apiKey: 'REPLACE_ME', url: 'REPLACE_ME' } }).output).toEqual({});
  });

  it('rejects sandbox settings without an API key instead of silently dropping them', () => {
    const { status, stderr } = runHook({ sandbox: { url: 'https://sandbox.example.com' } });
    expect(status).toBe(1);
    expect(stderr).toContain('sandbox host port set without an API key');
  });

  it('exports empty PEM paths without a client certificate, so Kibana uses the API key only', () => {
    const { output } = runHook({ sandbox: { apiKey: 'key' } });
    expect(output.env).toMatchObject({
      SANDBOX_API_KEY: 'key',
      SANDBOX_CLIENT_CERT_PATH: '',
      SANDBOX_CLIENT_KEY_PATH: '',
      SANDBOX_CA_CERT_PATH: '',
    });
  });

  it('requires the client certificate and key as a pair', () => {
    const { status, stderr } = runHook(
      { sandbox: { apiKey: 'key' } },
      { SANDBOX_CLIENT_CERT_PATH: CERT }
    );
    expect(status).toBe(1);
    expect(stderr).toContain('set both sandbox.ssl.certificate and sandbox.ssl.key');
    expect(runHook({ sandbox: { apiKey: 'key' } }, { SANDBOX_CLIENT_KEY_PATH: KEY }).status).toBe(
      1
    );
  });

  it('rejects input that is not a JSON object', () => {
    expect(runHook('not json').status).toBe(1);
  });

  it('never passes the API keys to jq as command-line arguments', () => {
    // A jq shim records every argv it receives, then defers to the real jq.
    const shimDir = mkdtempSync(Path.join(tmpdir(), 'scout-hook-jq-'));
    const argvLog = Path.join(shimDir, 'argv.log');
    const realJq = spawnSync('bash', ['-c', 'command -v jq'], { encoding: 'utf8' }).stdout.trim();
    writeFileSync(
      Path.join(shimDir, 'jq'),
      `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "${argvLog}"\nexec "${realJq}" "$@"\n`,
      { mode: 0o755 }
    );
    try {
      const { status } = runHook(
        {
          nightshift: {
            telemetry: { url: 'https://remote.example.com', apiKey: 'SECRET_ES_KEY' },
          },
          sandbox: { ...SANDBOX, apiKey: 'SECRET_API_KEY' },
        },
        { PATH: `${shimDir}:${process.env.PATH}` }
      );
      expect(status).toBe(0);
      const argv = readFileSync(argvLog, 'utf8');
      expect(argv).not.toContain('SECRET_API_KEY');
      expect(argv).not.toContain('SECRET_ES_KEY');
    } finally {
      rmSync(shimDir, { recursive: true, force: true });
    }
  });
  it('exports NIGHTSHIFT_DECISION_TREES only when the reinforcement micro-eval is selected', () => {
    expect(
      runHook({ sandbox: SANDBOX }, { NIGHTSHIFT_DATASETS: 'reinforcement' }).output.env
        .NIGHTSHIFT_DECISION_TREES
    ).toBe('true');
    expect(
      runHook({ sandbox: SANDBOX }, { NIGHTSHIFT_DATASETS: ' reinforcement ' }).output.env
        .NIGHTSHIFT_DECISION_TREES
    ).toBe('true');
    expect(
      runHook({ sandbox: SANDBOX }, { NIGHTSHIFT_DATASETS: 'trace-only' }).output.env
        .NIGHTSHIFT_DECISION_TREES
    ).toBeUndefined();
  });

  it('exports NIGHTSHIFT_DECISION_TREES on the reinforcement CI shard only', () => {
    expect(
      runHook({ sandbox: SANDBOX }, { EVAL_SHARD_ID: 'reinforcement' }).output.env
        .NIGHTSHIFT_DECISION_TREES
    ).toBe('true');
    expect(
      runHook({ sandbox: SANDBOX }, { EVAL_SHARD_ID: 'customer0' }).output.env
        .NIGHTSHIFT_DECISION_TREES
    ).toBeUndefined();
  });

  it('keeps dataset selection out of the server fingerprint', () => {
    expect(runHook({ sandbox: SANDBOX }, { NIGHTSHIFT_DATASET_NAME: 'first' }).output).toEqual(
      runHook(
        { sandbox: SANDBOX },
        { NIGHTSHIFT_DATASET_NAME: 'second', NIGHTSHIFT_DATASETS: 'trace-only' }
      ).output
    );
  });

  it('leaves dataset validation to Playwright, including startup without a sandbox', () => {
    const result = runHook(
      {},
      { NIGHTSHIFT_DATASET_NAME: 'stored', NIGHTSHIFT_EXAMPLES_FILE: 'examples.json' }
    );
    expect(result.status).toBe(0);
    expect(result.output).toEqual({});
  });

  it('exports the default connector set from the profile, with shell fallback', () => {
    const shell = {
      NIGHTSHIFT_ES_URL: 'https://shell.example.com',
      NIGHTSHIFT_ES_API_KEY: 'shell-key',
    };
    expect(runHook({ sandbox: SANDBOX }, shell).output.env).toMatchObject({
      ...shell,
      NIGHTSHIFT_CONNECTOR_SET: 'default',
      NIGHTSHIFT_CONNECTORS_KIBANA_CONFIG: Path.join(__dirname, 'connector_sets/default.yml'),
    });
    expect(
      runHook(
        {
          sandbox: SANDBOX,
          nightshift: {
            telemetry: { url: 'https://profile.example.com', apiKey: 'profile-key' },
          },
        },
        shell
      ).output.env
    ).toMatchObject({
      NIGHTSHIFT_ES_URL: 'https://profile.example.com',
      NIGHTSHIFT_ES_API_KEY: 'profile-key',
    });
  });

  it.each([{ url: 'https://remote.example.com' }, { apiKey: 'key' }])(
    'rejects incomplete Elasticsearch settings %j',
    (telemetry) => {
      const result = runHook({ sandbox: SANDBOX, nightshift: { telemetry } });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('requires both the Elasticsearch URL and API key');
    }
  );

  it('requires sandbox credentials for a connector set', () => {
    const result = runHook({
      nightshift: { telemetry: { url: 'https://remote.example.com', apiKey: 'key' } },
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('default connector set requires sandbox credentials');
  });

  describe('default connector set', () => {
    const ES = { url: 'https://remote.example.com', apiKey: 'remote-key' };
    const PROFILE = { sandbox: SANDBOX, nightshift: { telemetry: ES } };

    it('preconfigures the elasticsearch connector', () => {
      const { output } = runHook(PROFILE);
      expect(output).toEqual({
        env: {
          ...runHook({ sandbox: SANDBOX }).output.env,
          NIGHTSHIFT_CONNECTOR_SET: 'default',
          NIGHTSHIFT_CONNECTORS_KIBANA_CONFIG: Path.join(__dirname, 'connector_sets/default.yml'),
          NIGHTSHIFT_ES_URL: 'https://remote.example.com',
          NIGHTSHIFT_ES_API_KEY: 'remote-key',
        },
      });

      const originalEnv = process.env;
      process.env = { ...originalEnv, ...output.env };
      try {
        const { xpack } = getConfigFromFiles([
          output.env.SANDBOX_KIBANA_CONFIG,
          output.env.NIGHTSHIFT_CONNECTORS_KIBANA_CONFIG,
        ]);
        expect(xpack.actions.preconfigured.elasticsearch).toMatchObject({
          name: 'elasticsearch',
          actionTypeId: '.elasticsearch',
          config: { url: 'https://remote.example.com' },
          secrets: { authType: 'api_key_header', Authorization: 'ApiKey remote-key' },
        });
        // Connectors are saved on the investigator by the eval, not configured on the plugin.
        expect(xpack.nightshift_investigations).toBeUndefined();
      } finally {
        process.env = originalEnv;
      }
    });

    it('ignores a readable-indices hint left in the profile', () => {
      expect(
        runHook({
          ...PROFILE,
          nightshift: { ...PROFILE.nightshift, telemetry: { ...ES, readableIndices: 'logs-*' } },
        }).output
      ).toEqual(runHook(PROFILE).output);
    });

    it.each([{ url: 'https://other.example.com' }, { apiKey: 'rotated-key' }])(
      'changes the Scout fingerprint when Elasticsearch settings change: %j',
      (settings) => {
        // The evals CLI restarts a reused Scout whenever the hook's env output changes.
        const configured = runHook(PROFILE).output;
        expect(
          runHook({
            ...PROFILE,
            nightshift: { ...PROFILE.nightshift, telemetry: { ...ES, ...settings } },
          }).output
        ).not.toEqual(configured);
        expect(runHook({ sandbox: SANDBOX }).output).not.toEqual(configured);
      }
    );

    it.each([
      [{ url: 'https://profile.example.com' }, { NIGHTSHIFT_ES_API_KEY: 'k' }],
      [{ apiKey: 'profile-key' }, { NIGHTSHIFT_ES_URL: 'https://shell.example.com' }],
    ])(
      'rejects profile Elasticsearch %j with env %j: URL and key need one source',
      (telemetry, env) => {
        const { status, stderr } = runHook({ sandbox: SANDBOX, nightshift: { telemetry } }, env);
        expect(status).toBe(1);
        expect(stderr).toContain('requires both the Elasticsearch URL and API key from one source');
      }
    );

    describe('shell override of the profile key', () => {
      const override = {
        NIGHTSHIFT_ES_URL_OVERRIDE: 'https://override.example.com',
        NIGHTSHIFT_ES_API_KEY_OVERRIDE: 'override-key',
      };

      it('beats the profile block, which the plain shell variables never do', () => {
        const { output } = runHook(PROFILE, {
          ...override,
          NIGHTSHIFT_ES_URL: 'https://shell.example.com',
          NIGHTSHIFT_ES_API_KEY: 'shell-key',
        });
        expect(output.env).toMatchObject({
          NIGHTSHIFT_CONNECTOR_SET: 'default',
          NIGHTSHIFT_ES_URL: 'https://override.example.com',
          NIGHTSHIFT_ES_API_KEY: 'override-key',
        });
      });

      it.each<Record<string, string>>([
        { NIGHTSHIFT_ES_URL_OVERRIDE: 'https://override.example.com' },
        { NIGHTSHIFT_ES_API_KEY_OVERRIDE: 'SECRET_OVERRIDE_KEY' },
      ])('rejects an incomplete override %j without echoing credentials', (env) => {
        const { status, stderr } = runHook(PROFILE, env);
        expect(status).toBe(1);
        expect(stderr).toContain('must be set together');
        expect(stderr).not.toContain('SECRET_OVERRIDE_KEY');
      });

      it('still rejects embedded URL credentials', () => {
        const { status, stderr } = runHook(PROFILE, {
          NIGHTSHIFT_ES_URL_OVERRIDE: 'https://elastic:SECRET_PASSWORD@es.example.com',
          NIGHTSHIFT_ES_API_KEY_OVERRIDE: 'override-key',
        });
        expect(status).toBe(1);
        expect(stderr).toContain('Elasticsearch URL must not embed credentials');
        expect(stderr).not.toContain('SECRET_PASSWORD');
      });
    });

    it.each<Record<string, string>>([
      { NIGHTSHIFT_ES_URL: 'https://shell.example.com' },
      { NIGHTSHIFT_ES_API_KEY: 'SECRET_SHELL_KEY' },
    ])('rejects incomplete shell Elasticsearch settings %j without echoing credentials', (env) => {
      const { status, stderr } = runHook({ sandbox: SANDBOX }, env);
      expect(status).toBe(1);
      expect(stderr).toContain('requires both the Elasticsearch URL and API key from one source');
      expect(stderr).not.toContain('SECRET_SHELL_KEY');
    });

    it.each(['profile', 'shell'])('rejects embedded URL credentials from %s', (source) => {
      const url = 'https://elastic:SECRET_PASSWORD@es.example.com';
      const { status, stderr } =
        source === 'profile'
          ? runHook({
              ...PROFILE,
              nightshift: { ...PROFILE.nightshift, telemetry: { ...ES, url } },
            })
          : runHook(
              { sandbox: SANDBOX },
              { NIGHTSHIFT_ES_URL: url, NIGHTSHIFT_ES_API_KEY: 'remote-key' }
            );
      expect(status).toBe(1);
      expect(stderr).toContain('Elasticsearch URL must not embed credentials');
      expect(stderr).not.toContain('SECRET_PASSWORD');
    });
  });
});

describe('ORCA CI shard', () => {
  const orca = {
    url: 'https://orca.example:443',
    username: 'nightshift-orcabench-eval',
    password: 'orca-password',
  };
  const existing = {
    sandbox: SANDBOX,
    nightshift: { telemetry: { url: 'https://default.example', apiKey: 'default-key' } },
  };
  it('exports the ORCA eval user for the orcabench set, preconfigures no connector and keeps the sandbox', () => {
    const { status, output, stderr } = runHook(
      { ...existing, nightshiftOrcaEs: orca },
      { EVAL_SHARD_ID: 'orcabench' }
    );
    expect(status).toBe(0);
    expect(stderr).not.toContain(orca.password);
    expect(output.env).toEqual({
      ...runHook({ sandbox: SANDBOX }).output.env,
      NIGHTSHIFT_DATASETS: 'orcabench',
      NIGHTSHIFT_CONNECTOR_SET: 'orcabench',
      NIGHTSHIFT_ORCA_ES_URL: orca.url,
      NIGHTSHIFT_ORCA_ES_USERNAME: orca.username,
      NIGHTSHIFT_ORCA_ES_PASSWORD: orca.password,
    });
  });
  it('runs one slice of the release on an orcabench-<index>-of-<count> shard', () => {
    const whole = runHook({ ...existing, nightshiftOrcaEs: orca }, { EVAL_SHARD_ID: 'orcabench' });
    const { status, output } = runHook(
      { ...existing, nightshiftOrcaEs: orca },
      { EVAL_SHARD_ID: 'orcabench-2-of-5' }
    );
    expect(status).toBe(0);
    expect(output.env).toEqual({ ...whole.output.env, NIGHTSHIFT_ORCA_SLICE: '2/5' });
  });
  it.each(['orcabench-2', 'orcabench-a-of-5', 'my-orcabench-2-of-5'])(
    'does not treat %s as an ORCA shard',
    (shardId) => {
      const { output } = runHook(
        { ...existing, nightshiftOrcaEs: orca },
        { EVAL_SHARD_ID: shardId }
      );
      expect(output.env.NIGHTSHIFT_CONNECTOR_SET).toBe('default');
    }
  );
  it('uses the same credential for the no-flags variant, whose keys the eval restricts itself', () => {
    const run = (env: Record<string, string>) =>
      runHook({ ...existing, nightshiftOrcaEs: orca }, { EVAL_SHARD_ID: 'orcabench', ...env });
    expect(run({ NIGHTSHIFT_ORCA_TELEMETRY_VARIANT: 'no-flags' }).output).toEqual(run({}).output);
  });
  it('ignores read keys and hints left in the ORCA block', () => {
    expect(
      runHook(
        {
          ...existing,
          nightshiftOrcaEs: {
            ...orca,
            apiKey: 'unbounded-key',
            noFlagsApiKey: 'no-flags-key',
            readableIndices: 'Read orca indices.',
          },
        },
        { EVAL_SHARD_ID: 'orcabench' }
      ).output
    ).toEqual(
      runHook({ ...existing, nightshiftOrcaEs: orca }, { EVAL_SHARD_ID: 'orcabench' }).output
    );
  });
  it('ignores a shared evals config, so the suite secret is the only source of the ORCA credential', () => {
    const { status, stderr } = runHook(existing, {
      EVAL_SHARD_ID: 'orcabench',
      KBN_EVALS_CONFIG_B64: Buffer.from(JSON.stringify({ nightshiftOrcaEs: orca })).toString(
        'base64'
      ),
    });
    expect(status).toBe(1);
    expect(stderr).toContain('ORCA requires nightshiftOrcaEs');
  });
  it('keeps the default connector set in the customer0 shard', () => {
    const { output } = runHook(
      { ...existing, nightshiftOrcaEs: orca },
      { EVAL_SHARD_ID: 'customer0' }
    );
    expect(output.env).toMatchObject({
      NIGHTSHIFT_CONNECTOR_SET: 'default',
      NIGHTSHIFT_CONNECTORS_KIBANA_CONFIG: Path.join(__dirname, 'connector_sets/default.yml'),
      NIGHTSHIFT_ES_URL: existing.nightshift.telemetry.url,
      NIGHTSHIFT_ES_API_KEY: existing.nightshift.telemetry.apiKey,
    });
    expect(output.env).not.toHaveProperty('NIGHTSHIFT_ORCA_ES_PASSWORD');
  });
  it('starts the reinforcement shard with the default connector set and decision trees', () => {
    const { output } = runHook(
      { ...existing, nightshiftOrcaEs: orca },
      { EVAL_SHARD_ID: 'reinforcement' }
    );
    expect(output.env).toEqual({
      ...runHook({ ...existing, nightshiftOrcaEs: orca }, { EVAL_SHARD_ID: 'customer0' }).output
        .env,
      NIGHTSHIFT_DECISION_TREES: 'true',
    });
  });
  it('selects ORCA from NIGHTSHIFT_DATASETS for local runs outside CI', () => {
    const { output, status } = runHook(
      { ...existing, nightshiftOrcaEs: orca },
      { NIGHTSHIFT_DATASETS: 'orcabench' }
    );
    expect(status).toBe(0);
    expect(output.env.NIGHTSHIFT_CONNECTOR_SET).toBe('orcabench');
    expect(output.env.NIGHTSHIFT_ORCA_ES_USERNAME).toBe(orca.username);
  });
  it.each([
    undefined,
    { url: orca.url },
    { url: orca.url, apiKey: 'unbounded-key' },
    { url: orca.url, username: orca.username },
    { ...orca, password: 'REPLACE_ME' },
    { ...orca, url: 'https://user:password@orca.example' },
  ])(
    'fails without a complete ORCA credential instead of using the default set: %j',
    (nightshiftOrcaEs) => {
      const { status, stderr } = runHook(
        { ...existing, nightshiftOrcaEs },
        { EVAL_SHARD_ID: 'orcabench' }
      );
      expect(status).toBe(1);
      expect(stderr).toContain('ORCA requires nightshiftOrcaEs');
      expect(stderr).not.toContain('default-key');
      expect(stderr).not.toContain(orca.password);
    }
  );

  describe('knowledge switches', () => {
    const c0 = { url: 'https://c0-kibana-es.example', apiKey: 'c0-knowledge-key', spaceId: 'ops' };
    const orcaKnowledge = { url: 'https://orca-kibana-es.example', apiKey: 'orca-knowledge-key' };
    const withKnowledge = {
      ...existing,
      nightshiftOrcaEs: orca,
      nightshiftKnowledge: { default: c0, orcabench: orcaKnowledge },
    };

    it('exports nothing for knowledge when NIGHTSHIFT_KNOWLEDGE is unset', () => {
      expect(runHook(withKnowledge).output).toEqual(runHook(existing).output);
    });

    it("normalizes the selection and reads the connector set's own knowledge source", () => {
      expect(
        runHook(withKnowledge, { NIGHTSHIFT_KNOWLEDGE: ' wiki,memory,wiki ' }).output.env
      ).toMatchObject({
        NIGHTSHIFT_KNOWLEDGE: 'memory,wiki',
        NIGHTSHIFT_KNOWLEDGE_ES_URL: c0.url,
        NIGHTSHIFT_KNOWLEDGE_ES_API_KEY: c0.apiKey,
        NIGHTSHIFT_KNOWLEDGE_SPACE_ID: 'ops',
      });
      expect(
        runHook(withKnowledge, {
          EVAL_SHARD_ID: 'orcabench',
          NIGHTSHIFT_KNOWLEDGE: 'decision-trees',
        }).output.env
      ).toMatchObject({
        NIGHTSHIFT_KNOWLEDGE: 'decision-trees',
        NIGHTSHIFT_KNOWLEDGE_ES_URL: orcaKnowledge.url,
        NIGHTSHIFT_KNOWLEDGE_ES_API_KEY: orcaKnowledge.apiKey,
        NIGHTSHIFT_KNOWLEDGE_SPACE_ID: 'default',
      });
    });

    it('falls back to the shell knowledge source', () => {
      expect(
        runHook(existing, {
          NIGHTSHIFT_KNOWLEDGE: 'memory',
          NIGHTSHIFT_KNOWLEDGE_ES_URL: 'https://shell.example',
          NIGHTSHIFT_KNOWLEDGE_ES_API_KEY: 'shell-knowledge-key',
        }).output.env
      ).toMatchObject({
        NIGHTSHIFT_KNOWLEDGE_ES_URL: 'https://shell.example',
        NIGHTSHIFT_KNOWLEDGE_ES_API_KEY: 'shell-knowledge-key',
        NIGHTSHIFT_KNOWLEDGE_SPACE_ID: 'default',
      });
    });

    describe('from a snapshot', () => {
      const snapshotDir = mkdtempSync(Path.join(tmpdir(), 'scout-hook-knowledge-'));
      writeFileSync(Path.join(snapshotDir, 'manifest.json'), '{}');
      writeFileSync(Path.join(snapshotDir, 'memory.jsonl'), '');
      writeFileSync(Path.join(snapshotDir, 'wiki.jsonl'), '');
      afterAll(() => rmSync(snapshotDir, { recursive: true, force: true }));

      it('never imports a default-set snapshot into ORCA', () => {
        const { status, stderr } = runHook(withKnowledge, {
          NIGHTSHIFT_DATASETS: 'orcabench',
          NIGHTSHIFT_KNOWLEDGE: 'memory',
          NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR: snapshotDir,
        });
        expect(status).toBe(1);
        expect(stderr).toContain('snapshots require the default connector set');
      });

      it('exports the snapshot instead of a live source, without needing a key', () => {
        const { env } = runHook(existing, {
          NIGHTSHIFT_KNOWLEDGE: 'wiki,memory',
          NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR: snapshotDir,
        }).output;
        expect(env).toMatchObject({
          NIGHTSHIFT_KNOWLEDGE: 'memory,wiki',
          NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR: expect.stringMatching(/scout-hook-knowledge-/),
        });
        expect(env).not.toHaveProperty('NIGHTSHIFT_KNOWLEDGE_ES_URL');
        expect(env).not.toHaveProperty('NIGHTSHIFT_KNOWLEDGE_ES_API_KEY');
      });

      it('fails when a selected system has no file in the snapshot', () => {
        const { status, stderr } = runHook(existing, {
          NIGHTSHIFT_KNOWLEDGE: 'memory,decision-trees',
          NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR: snapshotDir,
        });
        expect(status).toBe(1);
        expect(stderr).toContain('has no readable decision-trees.jsonl');
      });
    });

    it.each([
      [
        withKnowledge,
        { NIGHTSHIFT_KNOWLEDGE: 'cortex' },
        "unknown NIGHTSHIFT_KNOWLEDGE system 'cortex'",
      ],
      [existing, { NIGHTSHIFT_KNOWLEDGE: 'memory' }, 'nightshiftKnowledge.default.url and apiKey'],
      [
        { ...existing, nightshiftOrcaEs: orca, nightshiftKnowledge: { default: c0 } },
        {
          EVAL_SHARD_ID: 'orcabench',
          NIGHTSHIFT_KNOWLEDGE: 'memory',
          NIGHTSHIFT_KNOWLEDGE_ES_URL: c0.url,
          NIGHTSHIFT_KNOWLEDGE_ES_API_KEY: c0.apiKey,
        },
        'nightshiftKnowledge.orcabench.url and apiKey',
      ],
      [{ sandbox: SANDBOX }, { NIGHTSHIFT_KNOWLEDGE: 'memory' }, 'requires a connector set'],
      [
        { ...existing, nightshiftKnowledge: { default: { ...c0, url: 'https://u:p@c0.example' } } },
        { NIGHTSHIFT_KNOWLEDGE: 'memory' },
        'no credentials in the URL',
      ],
    ])('fails early on an unusable selection or source (%#)', (config, env, message) => {
      const { status, stderr } = runHook(config, env);
      expect(status).toBe(1);
      expect(stderr).toContain(message);
      expect(stderr).not.toContain(c0.apiKey);
    });
  });
});
