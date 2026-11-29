/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { parseArgs } from 'util';
import { defaultsDeep } from 'lodash';
import { BehaviorSubject } from 'rxjs';

import { Env, getConfigFromFiles, type RawPackageInfo } from '@kbn/config';
import { REPO_ROOT } from '@kbn/repo-info';
import { getPackages } from '@kbn/repo-packages';
import { loadJsonFile } from '@kbn/utils';
import { Root } from '@kbn/core-root-server-internal';

import {
  buildMigratorManifest,
  serializeMigratorManifest,
  type MigratorManifest,
} from './migrator_manifest';

const SERVERLESS_CONFIG_PATH = join(REPO_ROOT, 'config', 'serverless.yml');
const PACKAGE_JSON_PATH = join(REPO_ROOT, 'package.json');
const REMOVED_TYPES_PATH = join(
  REPO_ROOT,
  'src/core/packages/saved-objects/server-internal/removed_types.json'
);
const WIP_TYPES_PATH = join(
  REPO_ROOT,
  'src/core/packages/saved-objects/server-internal/wip_types.json'
);
const MANIFEST_PLACEHOLDER_SECRET = 'manifest-generation-placeholder';

export interface GenerateMigratorManifestOptions {
  readonly outputPath?: string;
  readonly commitSha?: string;
}

export interface GenerateMigratorManifestResult {
  readonly manifest: MigratorManifest;
  readonly serialized: string;
  readonly outputPath?: string;
}

export interface MigratorManifestCliArgs {
  readonly outputPath: string;
  readonly commitSha?: string;
}

const resolveCommitSha = (explicitCommitSha?: string): string => {
  const fromArgsOrEnv = explicitCommitSha?.trim() || process.env.BUILDKITE_COMMIT?.trim();
  if (fromArgsOrEnv) {
    return fromArgsOrEnv;
  }
  const fromGit = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  }).trim();
  if (!fromGit) {
    throw new Error('Unable to resolve commit SHA from --commit-sha, BUILDKITE_COMMIT, or git');
  }
  return fromGit;
};

const createServerlessManifestConfig = (tempDataDir: string): Record<string, unknown> => {
  const baseServerlessConfig = getConfigFromFiles([SERVERLESS_CONFIG_PATH]);
  const buildTimeOverrides = {
    server: {
      autoListen: false,
    },
    path: {
      data: tempDataDir,
    },
    plugins: {
      forceEnableAllPlugins: true,
    },
    logging: {
      root: {
        level: 'error',
      },
    },
    xpack: {
      security: {
        uiam: {
          enabled: true,
          url: 'https://uiam.example.invalid',
          sharedSecret: MANIFEST_PLACEHOLDER_SECRET,
        },
      },
      cloud_integrations: {
        experiments: {
          launch_darkly: {
            sdk_key: MANIFEST_PLACEHOLDER_SECRET,
          },
        },
      },
      screenshotting: {
        browser: {
          autoDownload: false,
        },
      },
    },
  };

  return defaultsDeep({}, buildTimeOverrides, baseServerlessConfig);
};

const createServerlessManifestEnv = (commitSha: string): Env => {
  const rawPkg = loadJsonFile<RawPackageInfo>(PACKAGE_JSON_PATH);
  const pkgWithDist: RawPackageInfo = {
    ...rawPkg,
    build: {
      ...rawPkg.build,
      distributable: true,
      number: rawPkg.build?.number ?? 0,
      sha: commitSha,
      date: rawPkg.build?.date ?? new Date(0).toISOString(),
    },
  };

  return Env.createDefault(
    REPO_ROOT,
    {
      configs: [SERVERLESS_CONFIG_PATH],
      cliArgs: {
        dev: false,
        watch: false,
        basePath: false,
        runExamples: false,
        disableOptimizer: true,
        cache: false,
        dist: true,
        oss: false,
        serverless: true,
      },
      repoPackages: getPackages(REPO_ROOT),
    },
    pkgWithDist
  );
};

/** Parses CLI arguments for `scripts/generate_migrator_manifest.js`. */
export const parseGenerateMigratorManifestCliArgs = (
  argv: readonly string[]
): MigratorManifestCliArgs => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      output: { type: 'string', short: 'o' },
      'commit-sha': { type: 'string' },
    },
    strict: true,
    allowPositionals: false,
  });

  const outputPath = values.output?.trim();
  if (!outputPath) {
    throw new Error('Missing required option: --output <path>');
  }

  const commitSha = values['commit-sha']?.trim();
  return {
    outputPath,
    ...(commitSha ? { commitSha } : {}),
  };
};

/** Boots Kibana in Serverless production context without Elasticsearch and generates the Saved Objects version manifest. */
export const generateMigratorManifest = async (
  options: GenerateMigratorManifestOptions = {}
): Promise<GenerateMigratorManifestResult> => {
  const commitSha = resolveCommitSha(options.commitSha);
  const tempDataDir = mkdtempSync(join(tmpdir(), 'kbn-migrator-manifest-'));
  const env = createServerlessManifestEnv(commitSha);
  const config = createServerlessManifestConfig(tempDataDir);
  const root = new Root({ getConfig$: () => new BehaviorSubject(config) }, env);

  const manifest = await (async (): Promise<MigratorManifest> => {
    try {
      await root.preboot();
      const coreSetup = await root.setup();
      const typeRegistry = coreSetup.savedObjects.getTypeRegistry();

      return buildMigratorManifest({
        kibanaVersion: env.packageInfo.version,
        commitSha,
        removedTypes: loadJsonFile<string[]>(REMOVED_TYPES_PATH),
        wipTypes: loadJsonFile<string[]>(WIP_TYPES_PATH),
        discoveredPluginsMetadata: root.getDiscoveredPluginsMetadata(),
        savedObjectTypes: typeRegistry.getAllTypes(),
        getTypeOwner: (typeName) => typeRegistry.getTypeOwner(typeName),
      });
    } finally {
      await root.shutdown();
      rmSync(tempDataDir, { recursive: true, force: true });
    }
  })();

  const serialized = serializeMigratorManifest(manifest);
  const resolvedOutputPath = options.outputPath ? resolve(options.outputPath) : undefined;
  if (resolvedOutputPath) {
    mkdirSync(dirname(resolvedOutputPath), { recursive: true });
    writeFileSync(resolvedOutputPath, serialized, 'utf8');
  }

  return {
    manifest,
    serialized,
    ...(resolvedOutputPath ? { outputPath: resolvedOutputPath } : {}),
  };
};

/** CLI entrypoint invoked by `scripts/generate_migrator_manifest.js`. */
export const runGenerateMigratorManifestCli = async (
  argv: readonly string[] = process.argv.slice(2)
): Promise<void> => {
  const { outputPath, commitSha } = parseGenerateMigratorManifestCliArgs(argv);
  await generateMigratorManifest({ outputPath, commitSha });
};
