/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// THROWAWAY: narrows the pull request pipeline to the steps that failed in an earlier build, so a
// test PR only re-runs what it is investigating. Active only when focus_failed_steps.json exists,
// its `pullRequest` matches GITHUB_PR_NUMBER and CI_FOCUS_FAILED_STEPS is not 'false'.
//
// Applied at the two places steps enter the build: the generated pull request pipeline
// (`focusPipelineChunks`) and every dynamic upload via BuildkiteClient (`focusUploadedSteps`).

import fs from 'fs';
import path from 'path';
import { parse, stringify } from 'yaml';

export interface FocusConfig {
  pullRequest: number;
  /** Keys of steps that must stay even though they did not fail, because failed steps need them. */
  alwaysKeep: string[];
  failedStepKeys: string[];
}

type StepRecord = Record<string, unknown>;

const CONFIG_FILE = 'focus_failed_steps.json';

const isRecord = (value: unknown): value is StepRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function loadFocusConfig(env: NodeJS.ProcessEnv = process.env): FocusConfig | undefined {
  // Unit tests run with the build's environment (including GITHUB_PR_NUMBER); keep them unfiltered.
  if (env.CI_FOCUS_FAILED_STEPS === 'false' || env.JEST_WORKER_ID !== undefined) {
    return undefined;
  }

  const file = [
    path.resolve(process.cwd(), '.buildkite/pipeline-utils/buildkite', CONFIG_FILE),
    path.resolve(process.cwd(), 'pipeline-utils/buildkite', CONFIG_FILE),
  ].find((candidate) => fs.existsSync(candidate));
  if (!file) {
    return undefined;
  }

  const config = JSON.parse(fs.readFileSync(file, 'utf8')) as FocusConfig;
  return String(config.pullRequest) === env.GITHUB_PR_NUMBER ? config : undefined;
}

const getDependencyKeys = (step: StepRecord): string[] => {
  const dependsOn = step.depends_on;
  if (dependsOn == null) {
    return [];
  }
  return (Array.isArray(dependsOn) ? dependsOn : [dependsOn]).flatMap((dependency) => {
    if (typeof dependency === 'string') {
      return [dependency];
    }
    return isRecord(dependency) && typeof dependency.step === 'string' ? [dependency.step] : [];
  });
};

const isGroup = (step: StepRecord): boolean => Array.isArray(step.steps);

const isCommandStep = (step: StepRecord): boolean =>
  !isGroup(step) &&
  (typeof step.command === 'string' || Array.isArray(step.command) || 'commands' in step);

interface IndexEntry {
  step: StepRecord;
  ancestors: StepRecord[];
}

function indexSteps(
  steps: readonly unknown[],
  ancestors: StepRecord[],
  byKey: Map<string, IndexEntry>,
  keyless: IndexEntry[]
) {
  for (const step of steps) {
    if (!isRecord(step)) {
      continue;
    }
    if (typeof step.key === 'string') {
      byKey.set(step.key, { step, ancestors });
    } else if (!isGroup(step)) {
      keyless.push({ step, ancestors });
    }
    if (isGroup(step)) {
      indexSteps(step.steps as unknown[], [...ancestors, step], byKey, keyless);
    }
  }
}

/**
 * Keeps the steps whose key is in `failedStepKeys` or `alwaysKeep`, plus everything they depend on
 * (and the groups that contain them). Steps without a key (waiters, Post-Build) are kept. Automatic
 * retries are removed from every command step. Dependencies on steps that were removed are dropped.
 */
export function focusSteps<T>(steps: readonly T[], config: FocusConfig): T[] {
  const byKey = new Map<string, IndexEntry>();
  const keyless: IndexEntry[] = [];
  indexSteps(steps, [], byKey, keyless);

  const keep = new Set<string>();
  const visit = (key: string) => {
    const entry = byKey.get(key);
    if (!entry || keep.has(key)) {
      return;
    }
    keep.add(key);
    getDependencyKeys(entry.step).forEach(visit);
    entry.ancestors.forEach((ancestor) => {
      if (typeof ancestor.key === 'string') {
        visit(ancestor.key);
      }
    });
  };
  [...config.failedStepKeys, ...config.alwaysKeep].forEach(visit);
  // Kept steps without a key can still depend on keyed steps.
  keyless.forEach(({ step }) => getDependencyKeys(step).forEach(visit));

  const prune = (list: readonly unknown[]): unknown[] =>
    list.flatMap((step): unknown[] => {
      if (!isRecord(step)) {
        return [step]; // 'wait' and other bare-string steps
      }
      if (isGroup(step)) {
        const children = prune(step.steps as unknown[]);
        return children.length > 0 ? [{ ...step, steps: children }] : [];
      }
      if (typeof step.key === 'string' && !keep.has(step.key)) {
        return [];
      }
      return [isCommandStep(step) ? { ...step, retry: { automatic: false } } : step];
    });

  const pruned = prune(steps);

  const retainedKeys = new Set<string>();
  const collect = (list: readonly unknown[]) =>
    list.forEach((step) => {
      if (isRecord(step)) {
        if (typeof step.key === 'string') {
          retainedKeys.add(step.key);
        }
        if (isGroup(step)) {
          collect(step.steps as unknown[]);
        }
      }
    });
  collect(pruned);

  const removedKeys = new Set([...byKey.keys()].filter((key) => !retainedKeys.has(key)));
  const dropRemovedDependencies = (list: readonly unknown[]): unknown[] =>
    list.map((step) => {
      if (!isRecord(step)) {
        return step;
      }
      const next: StepRecord = { ...step };
      if (isGroup(next)) {
        next.steps = dropRemovedDependencies(next.steps as unknown[]);
      }
      if (next.depends_on != null) {
        const dependencies = Array.isArray(next.depends_on) ? next.depends_on : [next.depends_on];
        const dependsOn = dependencies.filter((dependency) => {
          const key = isRecord(dependency) ? dependency.step : dependency;
          return !(typeof key === 'string' && removedKeys.has(key));
        });
        if (dependsOn.length > 0) {
          next.depends_on = dependsOn;
        } else {
          delete next.depends_on;
        }
      }
      return next;
    });

  return dropRemovedDependencies(pruned) as T[];
}

/** For steps uploaded at runtime (jest, FTR, Scout lanes). Returns the input when focus is off. */
export function focusUploadedSteps<T>(steps: readonly T[]): T[] {
  const config = loadFocusConfig();
  if (!config) {
    return [...steps];
  }
  const focused = focusSteps(steps, config);
  console.warn(`[focus] kept ${focused.length} of ${steps.length} top-level steps in this upload`);
  return focused;
}

/** For the generated pull request pipeline: the concatenated YAML chunks form one document. */
export function focusPipelineChunks(chunks: string[]): string[] {
  const config = loadFocusConfig();
  if (!config) {
    return chunks;
  }

  const document = parse([...new Set(chunks)].join('\n'));
  if (!isRecord(document) || !Array.isArray(document.steps)) {
    return chunks;
  }

  const before = document.steps.length;
  const focused = focusSteps(document.steps, config);
  document.steps = focused;
  console.warn(`[focus] kept ${focused.length} of ${before} top-level pipeline steps`);
  return [stringify(document, { lineWidth: 0 })];
}
