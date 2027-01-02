/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { execFile } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import type { ToolingLog } from '@kbn/tooling-log';
import { errorMessage } from '../../emulator/schema/error_message';

/** The update-connector fixer workflow, whose firewall allowlist holds every manifest's spec hosts. */
export const FIXER_WORKFLOW = '.github/workflows/update-connector-fixer.md';
const FIXER_LOCK = '.github/workflows/update-connector-fixer.lock.yml';

type Command = readonly [command: string, args: readonly string[]];

const WRITE_HOSTS: Command = [
  'node',
  ['.github/scripts/connector_spec_hosts.js', '--write', FIXER_WORKFLOW],
];
const ENSURE_GH_AW: Command = ['node', ['scripts/ensure_gh_aw_version.js']];
const COMPILE: Command = ['gh', ['aw', 'compile', 'update-connector-fixer', '--no-check-update']];

/** Runs a command in the repository root, rejecting when it exits with an error. */
export type RunCommand = (command: string, args: readonly string[]) => Promise<void>;

const defaultRun =
  (cwd: string): RunCommand =>
  (command, args) =>
    new Promise((resolve, reject) => {
      execFile(command, args, { cwd, maxBuffer: 10 * 1024 * 1024 }, (error, _stdout, stderr) =>
        error ? reject(new Error(stderr.trim() || error.message)) : resolve()
      );
    });

const readOptional = async (file: string): Promise<string | undefined> => {
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return undefined;
  }
};

const commandLine = ([command, args]: Command): string => [command, ...args].join(' ');

/** What `updateFixerAllowedHosts` did: nothing to do, or the hosts and lock file were rewritten. */
export type FixerHostsOutcome = 'no_workflow' | 'unchanged' | 'updated';

/**
 * Regenerates the update-connector fixer's allowed hosts from the manifests and, when they
 * changed, recompiles its lock file with the pinned gh-aw, so both stay in sync with a new or
 * moved spec URL. Throws with the commands to run by hand when recompiling fails.
 */
export const updateFixerAllowedHosts = async ({
  repoRoot,
  log,
  run = defaultRun(repoRoot),
}: {
  readonly repoRoot: string;
  readonly log: ToolingLog;
  readonly run?: RunCommand;
}): Promise<FixerHostsOutcome> => {
  const workflow = path.join(repoRoot, FIXER_WORKFLOW);
  const before = await readOptional(workflow);
  if (before === undefined) {
    return 'no_workflow';
  }
  await run(...WRITE_HOSTS);
  if ((await readOptional(workflow)) === before) {
    return 'unchanged';
  }
  log.info(`The spec hosts changed; recompiling ${FIXER_LOCK} with the pinned gh-aw`);
  try {
    for (const command of [ENSURE_GH_AW, COMPILE]) {
      await run(...command);
    }
  } catch (error) {
    throw new Error(
      `Updated the allowed hosts in ${FIXER_WORKFLOW}, but recompiling ${FIXER_LOCK} failed: ${errorMessage(
        error
      )}\nRun \`${commandLine(ENSURE_GH_AW)} && ${commandLine(COMPILE)}\`, then commit both files.`
    );
  }
  log.info(
    `Updated: ${FIXER_WORKFLOW} and ${FIXER_LOCK}; commit both with the vendor API artifacts`
  );
  return 'updated';
};
