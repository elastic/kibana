/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { execFileSync, execSync } from 'child_process';
import { existsSync } from 'fs';
import path from 'path';
import { getKibanaDir } from '../utils.ts';

const moonOptions = () => ({
  cwd: getKibanaDir(),
  encoding: 'utf8' as const,
  maxBuffer: 64 * 1024 * 1024,
  timeout: 120_000,
});

/** Resolves `moon`'s absolute path — run via `node`, not yarn, so it's not on `PATH`. */
export function getMoonBinPath(): string {
  const moonBinPath = path.resolve(getKibanaDir(), 'node_modules/.bin/moon');
  if (existsSync(moonBinPath)) {
    return moonBinPath;
  }

  return execSync('pnpm --silent exec which moon', {
    cwd: getKibanaDir(),
    encoding: 'utf8',
  }).trim();
}

/** Ask Moon for committed changes, including deletions and both sides of renames. */
export function queryMoonChangedFiles(base: string, head: string): string[] {
  const output = execFileSync(
    getMoonBinPath(),
    [
      'query',
      'changed-files',
      '--remote',
      '--default-branch=false',
      '--base',
      base,
      '--head',
      head,
    ],
    moonOptions()
  );
  const { files } = JSON.parse(output) as { files: string[] };
  if (!Array.isArray(files) || !files.every((file) => typeof file === 'string' && file.length)) {
    throw new Error('Invalid changed files from Moon');
  }
  return files;
}

interface MoonTask {
  args?: readonly string[];
  deps?: ReadonlyArray<{ target: string }>;
}

/** Query a project's runnable tasks, optionally restricting them to the affected graph. */
export function queryMoonTasks(
  project: string,
  files?: readonly string[]
): Record<string, MoonTask> {
  const args = ['query', 'tasks', '--project', `^${project}$`];
  if (files) args.push('--affected', '--downstream', 'deep');
  const output = execFileSync(getMoonBinPath(), args, {
    ...moonOptions(),
    input: files && JSON.stringify({ files }),
  });
  const { tasks } = JSON.parse(output) as { tasks: Record<string, Record<string, MoonTask>> };
  return tasks[project] ?? {};
}

export function getAffectedProjectsMoon(
  mergeBase: string,
  includeDownstream: boolean
): Set<string> {
  const options = moonOptions();
  const base = execFileSync('git', ['merge-base', mergeBase, 'HEAD'], options).trim();
  const args = ['query', 'projects', '--affected'];
  if (includeDownstream) args.push('--downstream', 'deep');
  const output = execFileSync(getMoonBinPath(), args, {
    ...options,
    env: { ...process.env, MOON_BASE: base, MOON_HEAD: 'HEAD' },
  });
  const { projects } = JSON.parse(output) as { projects: Array<{ id: string }> };
  return new Set(projects.map(({ id }) => id));
}
