/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'fs';
import Path from 'path';

import { REPO_ROOT } from './paths.mjs';
import { createCliError } from './cli_error.mjs';
import { dedent } from './indent.mjs';
import { spawnSync } from './spawn.mjs';

const PNPM_REL = 'src/dev/kbn_pm/pnpm';
const PNPM_DIR = Path.resolve(REPO_ROOT, PNPM_REL);
const BIN_DIR = Path.resolve(PNPM_DIR, 'node_modules/.bin');
const PNPM_BIN = Path.resolve(BIN_DIR, 'pnpm');

/**
 * @param {string} path
 */
const readJson = (path) => JSON.parse(Fs.readFileSync(path, 'utf8'));

/**
 * @returns {string | undefined}
 */
const installedVersion = () => {
  try {
    return readJson(Path.resolve(PNPM_DIR, 'node_modules/pnpm/package.json')).version;
  } catch {
    return undefined;
  }
};

/** @type {string | undefined} */
let pnpmBin;

/**
 * Resolve the pnpm binary pinned by src/dev/kbn_pm/pnpm/package-lock.json, installing it with `npm ci` when missing or outdated.
 * @param {import('src/platform/packages/private/kbn-some-dev-log').SomeDevLog} [log]
 * @returns {string}
 */
export const getPnpmBin = (log) => {
  if (pnpmBin) {
    return pnpmBin;
  }

  const { engines, packageManager } = readJson(Path.resolve(REPO_ROOT, 'package.json'));
  const required = String(engines.pnpm).replace(/^\D*/, '');
  if (packageManager !== `pnpm@${required}`) {
    throw createCliError(
      `package.json "packageManager" is ${packageManager} but "engines.pnpm" requires ${required}`
    );
  }
  const { devDependencies } = readJson(Path.resolve(PNPM_DIR, 'package.json'));
  if (devDependencies.pnpm !== required) {
    throw createCliError(
      `${PNPM_REL}/package.json pins pnpm ${devDependencies.pnpm} but package.json "engines.pnpm" requires ${required}`
    );
  }

  const envPaths = (process.env.PATH ?? '').split(Path.delimiter);

  if (installedVersion() !== required) {
    log?.info(`installing pnpm v${required} from ${PNPM_REL}/package-lock.json`);
    spawnSync('npm', ['ci'], { cwd: PNPM_DIR });

    if (installedVersion() !== required) {
      throw createCliError(`'npm ci' in ${PNPM_REL} did not install pnpm v${required}`);
    }
    log?.success(`pnpm v${required} installed`);

    if (!envPaths.includes(BIN_DIR)) {
      log?.info(dedent`
        To use this pnpm in your shell:

          export PATH="${BIN_DIR}:$PATH"
      `);
    }
  }

  if (!envPaths.includes(BIN_DIR)) {
    process.env.PATH = [BIN_DIR, ...envPaths].join(Path.delimiter);
  }

  pnpmBin = PNPM_BIN;
  return pnpmBin;
};
