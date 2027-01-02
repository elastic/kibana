/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { queryMoonTasks } from '../../affected-packages/strategy_moon.ts';
import { FTR_WORKLOADS, type FtrWorkload, getFtrWorkloadEntries } from './ftr_workloads.ts';

export type FtrSelection =
  | { mode: 'full' }
  | { mode: 'skip' }
  | { mode: 'workloads'; workloads: readonly FtrWorkload[] };

/** Applies a dependency-based decision to the configs already eligible for this build. */
export function filterFtrManifestEntries<T extends { domain: string; path: string }>(
  entries: readonly T[],
  selection: FtrSelection
): T[] {
  if (selection.mode === 'full') return [...entries];
  if (selection.mode === 'skip') return [];
  return getFtrWorkloadEntries(entries, selection.workloads);
}

const queryWorkloads = (files?: string[]): FtrWorkload[] =>
  Object.entries(queryMoonTasks('ftr', files)).map(([name, { args, deps }]) => {
    const workload = FTR_WORKLOADS.find((id) => id === args?.[1]);
    if (workload !== name || !deps?.some(({ target }) => target === 'ftr:shared')) {
      throw new Error(`Invalid Moon task ftr:${name}`);
    }
    return workload;
  });

/** Ask Moon which FTR workloads would run before splitting them across workers. */
export function getFtrSelection(
  changedFiles: string[],
  limitSolutions?: readonly string[]
): FtrSelection {
  if (!changedFiles.length) return { mode: 'full' };

  try {
    const workloads = queryWorkloads(changedFiles);
    if (!workloads.length) {
      // An unregistered project also returns no affected tasks.
      const modeled = queryWorkloads();
      if (!FTR_WORKLOADS.every((name) => modeled.includes(name))) {
        throw new Error('Incomplete Moon FTR project');
      }
      return { mode: 'skip' };
    }

    // Preserve manual scoping and full coverage for changes spanning multiple solutions.
    if (limitSolutions === undefined && workloads.includes('platform') && workloads.length === 2) {
      return { mode: 'workloads', workloads };
    }
  } catch (error) {
    console.error('Moon FTR selection failed, keeping full FTR coverage', error);
  }
  return { mode: 'full' };
}
