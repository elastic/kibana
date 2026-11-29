/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { spawn, type ChildProcess } from 'child_process';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import execa from 'execa';
import { withTimeout } from '@kbn/std';
import { ToolingLog } from '@kbn/tooling-log';
import { Build } from '../../lib/build';
import { getMockConfig } from '../../lib/__mocks__/get_config';
import { DOWNLOAD_PLATFORMS, SERVERLESS_PLATFORMS, type Platform } from '../../lib/platform';
import { CopyBinScripts } from './copy_bin_scripts_task';

interface InvocationRecord {
  readonly pid: number;
  readonly argv: readonly string[];
  readonly env: {
    readonly KBN_MIGRATOR_MANIFEST_PATH?: string;
    readonly NODE_ENV?: string;
    readonly NODE_OPTIONS?: string;
  };
}

interface ExitOutcome {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

interface DistributionOptions {
  readonly platform?: Platform;
  readonly createManifest?: boolean;
  readonly manifestMode?: number;
  readonly nodeOptionsFile?: string;
  readonly preflightExitCode?: number;
  readonly kibanaExitCode?: number;
  readonly preflightScript?: string;
}

interface DistributionFixture {
  readonly root: string;
  readonly launcherPath: string;
  readonly manifestPath: string;
  readonly preflightRecordPath: string;
  readonly kibanaRecordPath: string;
}

const buildRecorderScript = (outputPath: string, exitCode: number): string =>
  [
    "const { writeFileSync } = require('fs');",
    `writeFileSync(${JSON.stringify(outputPath)}, JSON.stringify({`,
    '  pid: process.pid,',
    '  argv: process.argv.slice(2),',
    '  env: {',
    '    KBN_MIGRATOR_MANIFEST_PATH: process.env.KBN_MIGRATOR_MANIFEST_PATH,',
    '    NODE_ENV: process.env.NODE_ENV,',
    '    NODE_OPTIONS: process.env.NODE_OPTIONS,',
    '  },',
    '}));',
    `process.exit(${exitCode});`,
  ].join('\n');

const buildSlowPreflightScript = (
  readyPath: string,
  signalPath: string,
  ignoreSigint: boolean
): string =>
  [
    "const { renameSync, writeFileSync } = require('fs');",
    "process.on('SIGTERM', () => {",
    `  writeFileSync(${JSON.stringify(signalPath)}, 'SIGTERM');`,
    '  process.exit(143);',
    '});',
    ...(ignoreSigint
      ? [`process.on('SIGINT', () => { writeFileSync(${JSON.stringify(signalPath)}, 'SIGINT'); });`]
      : []),
    `const tmp = ${JSON.stringify(`${readyPath}.tmp`)};`,
    'writeFileSync(tmp, String(process.pid));',
    `renameSync(tmp, ${JSON.stringify(readyPath)});`,
    'setInterval(() => {}, 10000);',
  ].join('\n');

const buildLauncherEnv = (overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries({
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: process.env.HOME ?? tmpdir(),
      NODE_OPTIONS: '',
      KBN_NODE_OPTS: '',
      NODE_OPTIONS_HEAPSNAPSHOT_DEFAULT: '',
      ELASTIC_CONTAINER: '',
      KBN_MIGRATOR_FAST_PATH_ENABLED: 'true',
      NODE_ROLES: '["migrator"]',
      ...overrides,
    }).filter((entry): entry is [string, string] => entry[1] !== undefined)
  );

const readRecord = (path: string): Promise<InvocationRecord | null> =>
  readFile(path, 'utf8').then(
    (raw) => JSON.parse(raw) as InvocationRecord,
    () => null
  );

const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const waitForPidFile = async (path: string, timeoutMs: number): Promise<number> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const raw = await readFile(path, 'utf8').catch(() => null);
    if (raw !== null && raw.trim().length > 0) {
      return Number(raw.trim());
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error(`Timed out waiting for ready marker at ${path}`);
};

const spawnLauncher = (
  launcherPath: string,
  args: readonly string[] = [],
  envOverrides: Record<string, string | undefined> = {}
): { readonly child: ChildProcess; readonly exitPromise: Promise<ExitOutcome> } => {
  const child = spawn('/bin/sh', [launcherPath, ...args], {
    env: buildLauncherEnv(envOverrides),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exitPromise = new Promise<ExitOutcome>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  return { child, exitPromise };
};

const writeOptionalFixtures = async (
  root: string,
  manifestPath: string,
  options: DistributionOptions
): Promise<void> => {
  if (options.createManifest !== false) {
    await mkdir(join(root, 'config_defaults'), { recursive: true });
    await writeFile(manifestPath, '{"schemaVersion":1}\n');
    if (options.manifestMode !== undefined) {
      await chmod(manifestPath, options.manifestMode);
    }
  }
  if (options.nodeOptionsFile !== undefined) {
    await mkdir(join(root, 'config'), { recursive: true });
    await writeFile(join(root, 'config/node.options'), options.nodeOptionsFile);
  }
};

const withDistribution = async (
  options: DistributionOptions,
  fn: (dist: DistributionFixture) => Promise<void>
): Promise<void> => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'kibana-migrator-fast-path-')));
  const config = getMockConfig();
  const build = new Build(config);
  const manifestPath = join(root, 'config_defaults/migrator-manifest.json');
  const preflightRecordPath = join(root, 'preflight-record.json');
  const kibanaRecordPath = join(root, 'kibana-record.json');

  try {
    jest
      .spyOn(config, 'getTargetPlatforms')
      .mockReturnValue([options.platform ?? SERVERLESS_PLATFORMS[0]]);
    jest
      .spyOn(build, 'resolvePathForPlatform')
      .mockImplementation((_platform, ...paths) => join(root, ...paths));
    await CopyBinScripts.run(config, new ToolingLog(), build);

    await Promise.all([
      mkdir(join(root, 'data'), { recursive: true }),
      mkdir(join(root, 'node/default/bin'), { recursive: true }),
      mkdir(join(root, 'node_modules/@kbn/cli/migrator_preflight'), { recursive: true }),
      mkdir(join(root, 'node_modules/@kbn/cli/kibana'), { recursive: true }),
    ]);
    await symlink(process.execPath, join(root, 'node/default/bin/node'));
    await writeOptionalFixtures(root, manifestPath, options);

    await Promise.all([
      writeFile(
        join(root, 'node_modules/@kbn/cli/migrator_preflight/dist.js'),
        options.preflightScript ??
          buildRecorderScript(preflightRecordPath, options.preflightExitCode ?? 0)
      ),
      writeFile(
        join(root, 'node_modules/@kbn/cli/kibana/dist.js'),
        buildRecorderScript(kibanaRecordPath, options.kibanaExitCode ?? 0)
      ),
    ]);

    await fn({
      root,
      launcherPath: join(root, 'bin/kibana'),
      manifestPath,
      preflightRecordPath,
      kibanaRecordPath,
    });
  } finally {
    jest.restoreAllMocks();
    await chmod(manifestPath, 0o644).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
};

const runLauncher = (
  launcherPath: string,
  args: readonly string[] = [],
  envOverrides: Record<string, string | undefined> = {}
) =>
  execa('/bin/sh', [launcherPath, ...args], {
    env: buildLauncherEnv(envOverrides),
    extendEnv: false,
    reject: false,
  });

const expectBypassedToFullKibana = async (
  dist: DistributionFixture,
  exitCode: number
): Promise<void> => {
  expect(exitCode).toBe(0);
  expect(await readRecord(dist.preflightRecordPath)).toBeNull();
  expect(await readRecord(dist.kibanaRecordPath)).not.toBeNull();
};

const runSignalScenario = async (
  signalToSend: 'SIGTERM' | 'SIGINT',
  expectedExitCode: number,
  ignoreSigint: boolean
): Promise<void> => {
  await withDistribution({}, async (dist) => {
    const readyPath = join(dist.root, 'preflight-ready.pid');
    const signalPath = join(dist.root, 'preflight-signal.txt');
    await writeFile(
      join(dist.root, 'node_modules/@kbn/cli/migrator_preflight/dist.js'),
      buildSlowPreflightScript(readyPath, signalPath, ignoreSigint)
    );

    const { child, exitPromise } = spawnLauncher(dist.launcherPath, ['--serve']);
    try {
      const preflightPid = await waitForPidFile(readyPath, 5000);
      child.kill(signalToSend);
      const outcome = await withTimeout({ promise: exitPromise, timeoutMs: 5000 });

      expect(outcome).toEqual({
        timedout: false,
        value: { code: expectedExitCode, signal: null },
      });
      expect(await readFile(signalPath, 'utf8')).toBe('SIGTERM');
      expect(isProcessAlive(preflightPid)).toBe(false);
      expect(await readRecord(dist.kibanaRecordPath)).toBeNull();
    } finally {
      if (child.exitCode === null) {
        child.kill('SIGKILL');
      }
    }
  });
};

describe('bin/kibana migrator fast-path launcher dispatch', () => {
  it.each([
    ['serverless', SERVERLESS_PLATFORMS[0]],
    ['non-serverless', DOWNLOAD_PLATFORMS[0]],
  ])('passes /bin/sh -n syntax check for %s rendered script', async (_label, platform) => {
    await withDistribution({ platform }, async (dist) => {
      const result = await execa('/bin/sh', ['-n', dist.launcherPath], { reject: false });
      expect(result.exitCode).toBe(0);
    });
  });

  it('exits 0 without booting full Kibana when preflight verifies a noop', async () => {
    const args = ['--flag', 'value with spaces', '--quoted="a b"', "single'quote"];
    await withDistribution({}, async (dist) => {
      const result = await runLauncher(dist.launcherPath, args);
      const preflight = await readRecord(dist.preflightRecordPath);

      expect(result.exitCode).toBe(0);
      expect(await readRecord(dist.kibanaRecordPath)).toBeNull();
      expect(preflight?.argv).toEqual(args);
      expect(preflight?.env.KBN_MIGRATOR_MANIFEST_PATH).toBe(dist.manifestPath);
      expect(preflight?.env.NODE_ENV).toBe('production');
      expect(preflight?.env.NODE_OPTIONS?.trim().endsWith('--unhandled-rejections=throw')).toBe(
        true
      );
    });
  });

  it('falls back via exec to full Kibana preserving args, exit code, and clean NODE_OPTIONS', async () => {
    const args = ['--config', '/tmp/my config/kibana.yml', '--custom="x y"', "a'b"];
    await withDistribution({ preflightExitCode: 1, kibanaExitCode: 42 }, async (dist) => {
      const { child, exitPromise } = spawnLauncher(dist.launcherPath, args);
      const outcome = await exitPromise;
      const kibana = await readRecord(dist.kibanaRecordPath);

      expect(outcome).toEqual({ code: 42, signal: null });
      expect(await readRecord(dist.preflightRecordPath)).not.toBeNull();
      expect(kibana?.pid).toBe(child.pid);
      expect(kibana?.argv).toEqual(args);
      expect(kibana?.env.NODE_ENV).toBe('production');
      expect(kibana?.env.NODE_OPTIONS).not.toContain('--unhandled-rejections=throw');
      expect(kibana?.env.KBN_MIGRATOR_MANIFEST_PATH).toBeUndefined();
    });
  });

  it('forwards SIGTERM to preflight, exits 143, and never boots full Kibana', async () => {
    await runSignalScenario('SIGTERM', 143, false);
  });

  it('forwards SIGTERM on SIGINT so background preflight exits cleanly with 130', async () => {
    await runSignalScenario('SIGINT', 130, true);
  });

  it.each([undefined, '', 'false', '1', 'TRUE'])(
    'bypasses preflight when KBN_MIGRATOR_FAST_PATH_ENABLED=%s',
    async (toggle) => {
      await withDistribution({}, async (dist) => {
        const result = await runLauncher(dist.launcherPath, ['--serve'], {
          KBN_MIGRATOR_FAST_PATH_ENABLED: toggle,
        });
        await expectBypassedToFullKibana(dist, result.exitCode);
      });
    }
  );

  it('bypasses preflight when the manifest file is absent or unreadable', async () => {
    await withDistribution({ createManifest: false }, async (dist) => {
      const result = await runLauncher(dist.launcherPath);
      await expectBypassedToFullKibana(dist, result.exitCode);
    });
    if (process.getuid?.() !== 0) {
      await withDistribution({ manifestMode: 0o000 }, async (dist) => {
        const result = await runLauncher(dist.launcherPath);
        await expectBypassedToFullKibana(dist, result.exitCode);
      });
    }
  });

  it('uses and forwards a custom readable KBN_MIGRATOR_MANIFEST_PATH override', async () => {
    await withDistribution({ createManifest: false }, async (dist) => {
      const customManifest = join(dist.root, 'custom-manifest.json');
      await writeFile(customManifest, '{"schemaVersion":1}\n');

      const result = await runLauncher(dist.launcherPath, [], {
        KBN_MIGRATOR_MANIFEST_PATH: customManifest,
      });
      const preflight = await readRecord(dist.preflightRecordPath);

      expect(result.exitCode).toBe(0);
      expect(preflight?.env.KBN_MIGRATOR_MANIFEST_PATH).toBe(customManifest);
      expect(await readRecord(dist.kibanaRecordPath)).toBeNull();
    });
  });

  it('omits preflight dispatch from non-Serverless rendered bin/kibana', async () => {
    await withDistribution({ platform: DOWNLOAD_PLATFORMS[0] }, async (dist) => {
      const rendered = await readFile(dist.launcherPath, 'utf8');
      const result = await runLauncher(dist.launcherPath);

      expect(rendered).not.toContain('migrator_preflight');
      expect(rendered).not.toContain('KBN_MIGRATOR_FAST_PATH_ENABLED');
      await expectBypassedToFullKibana(dist, result.exitCode);
    });
  });

  it.each([
    undefined,
    '["ui"]',
    '["background_tasks"]',
    '["migrator","ui"]',
    '["migrator", "ui"]',
    '["migrator"] ',
    'migrator',
  ])('bypasses preflight for non-migrator or malformed NODE_ROLES=%s', async (roles) => {
    await withDistribution({}, async (dist) => {
      const result = await runLauncher(dist.launcherPath, [], { NODE_ROLES: roles });
      await expectBypassedToFullKibana(dist, result.exitCode);
    });
  });

  it('overrides --unhandled-rejections=warn so unhandled rejections fail closed to full Kibana', async () => {
    await withDistribution(
      {
        nodeOptionsFile: '--unhandled-rejections=warn\n--dns-result-order=ipv4first\n',
        preflightScript: "Promise.reject(new Error('boom'));\n",
      },
      async (dist) => {
        const result = await runLauncher(dist.launcherPath, ['--serve']);
        const kibana = await readRecord(dist.kibanaRecordPath);

        expect(result.exitCode).toBe(0);
        expect(kibana?.argv).toEqual(['--serve']);
        expect(kibana?.env.NODE_OPTIONS).toContain('--unhandled-rejections=warn');
        expect(kibana?.env.NODE_OPTIONS).not.toContain('--unhandled-rejections=throw');
      }
    );
  });
});
