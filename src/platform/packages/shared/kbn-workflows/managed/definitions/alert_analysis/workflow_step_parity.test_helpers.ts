/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isEqual } from 'lodash';
import { parse } from 'yaml';

type StepRecord = Record<string, unknown>;

interface ParentRef {
  name: string;
  /** The list of the parent that holds the step (`steps`, `else`). */
  listKey: string;
}

interface FlatStep {
  name: string;
  /** The enclosing steps and the list of each that holds the step, outermost first. */
  parents: ParentRef[];
  /** The step without its nested steps. Nested steps are compared as steps of their own. */
  own: StepRecord;
}

export interface RewrittenStep {
  name: string;
  /** Top-level step fields whose value differs from the original. */
  changedFields: string[];
}

export interface StepParityReport {
  /** Steps of the original that the copy does not have. */
  removed: string[];
  /** Steps that exist in both but differ. */
  rewritten: RewrittenStep[];
  /** Steps that only the copy has. A copy must be a removal, so this must be empty. */
  added: string[];
  /** Steps of the copy that moved to another parent. */
  moved: string[];
  /** Kept steps whose relative order differs from the original. */
  reordered: string[];
  /** Number of steps that are identical to the original. */
  identicalCount: number;
}

const isStepRecord = (value: unknown): value is StepRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isStepList = (value: unknown): value is StepRecord[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every(
    (item) => isStepRecord(item) && typeof item.name === 'string' && typeof item.type === 'string'
  );

const flattenSteps = (steps: StepRecord[], parents: ParentRef[] = []): FlatStep[] =>
  steps.flatMap((step) => {
    const own: StepRecord = {};
    const nested: Array<{ listKey: string; children: StepRecord[] }> = [];
    for (const [key, value] of Object.entries(step)) {
      if (isStepList(value)) {
        nested.push({ listKey: key, children: value });
      } else {
        own[key] = value;
      }
    }
    // Which lists exist is part of the parent: dropping a whole list shows up as a rewrite of it.
    // A child that moves between lists (`steps` to `else`) shows up as moved, through `parents`.
    own.__nestedKeys = nested.map(({ listKey }) => listKey);
    const name = String(step.name);
    return [
      { name, parents, own },
      ...nested.flatMap(({ listKey, children }) =>
        flattenSteps(children, [...parents, { name, listKey }])
      ),
    ];
  });

const parseSteps = (yaml: string): FlatStep[] => {
  const { steps } = parse(yaml) as { steps?: unknown };
  if (!isStepList(steps)) {
    throw new Error('The workflow YAML has no `steps` list');
  }
  return flattenSteps(steps);
};

const assertUniqueNames = (steps: FlatStep[], label: string): void => {
  const seen = new Set<string>();
  for (const { name } of steps) {
    if (seen.has(name)) {
      throw new Error(`Step name "${name}" is not unique in the ${label} workflow`);
    }
    seen.add(name);
  }
};

const changedFieldsOf = (original: StepRecord, copy: StepRecord): string[] =>
  [...new Set([...Object.keys(original), ...Object.keys(copy)])]
    .filter((key) => !isEqual(original[key], copy[key]))
    .map((key) => (key === '__nestedKeys' ? 'nested step lists' : key))
    .sort();

/** Names in `names` that fall outside a longest common subsequence with `reference`. */
const findReordered = (reference: string[], names: string[]): string[] => {
  const table = Array.from({ length: reference.length + 1 }, () =>
    new Array<number>(names.length + 1).fill(0)
  );
  for (let i = reference.length - 1; i >= 0; i--) {
    for (let j = names.length - 1; j >= 0; j--) {
      table[i][j] =
        reference[i] === names[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const inOrder = new Set<string>();
  let i = 0;
  let j = 0;
  while (i < reference.length && j < names.length) {
    if (reference[i] === names[j]) {
      inOrder.add(names[j]);
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return names.filter((name) => !inOrder.has(name));
};

/**
 * Compares a copy of a workflow with its original, step by step, matching steps by name.
 * The comparison ignores everything outside `steps` (triggers, consts, settings).
 */
export const compareWorkflowSteps = (originalYaml: string, copyYaml: string): StepParityReport => {
  const original = parseSteps(originalYaml);
  const copy = parseSteps(copyYaml);
  assertUniqueNames(original, 'original');
  assertUniqueNames(copy, 'copy');

  const originalByName = new Map(original.map((step) => [step.name, step]));
  const copyByName = new Map(copy.map((step) => [step.name, step]));

  const removed = original.filter(({ name }) => !copyByName.has(name)).map(({ name }) => name);
  const added = copy.filter(({ name }) => !originalByName.has(name)).map(({ name }) => name);

  const rewritten: RewrittenStep[] = [];
  const moved: string[] = [];
  let identicalCount = 0;
  for (const step of copy) {
    const counterpart = originalByName.get(step.name);
    if (counterpart) {
      if (isEqual(counterpart.own, step.own)) {
        identicalCount++;
      } else {
        rewritten.push({
          name: step.name,
          changedFields: changedFieldsOf(counterpart.own, step.own),
        });
      }
      // A removed ancestor is not a move: only compare the parents the copy kept.
      const keptParents = (parents: ParentRef[]) =>
        parents.filter(({ name }) => copyByName.has(name));
      if (!isEqual(keptParents(counterpart.parents), keptParents(step.parents))) {
        moved.push(step.name);
      }
    }
  }

  const keptNames = copy.map(({ name }) => name).filter((name) => originalByName.has(name));
  const reordered = findReordered(
    original.map(({ name }) => name).filter((name) => copyByName.has(name)),
    keptNames
  );

  return { removed, rewritten, added, moved, reordered, identicalCount };
};

/** Renders the report as text, for a failure message or a PR description. */
export const formatStepParityReport = (report: StepParityReport): string => {
  const list = (title: string, items: string[]) =>
    `${title} (${items.length})${items.map((item) => `\n  - ${item}`).join('')}`;
  return [
    `Identical steps: ${report.identicalCount}`,
    list('Removed steps', report.removed),
    list(
      'Rewritten steps',
      report.rewritten.map(({ name, changedFields }) => `${name}: ${changedFields.join(', ')}`)
    ),
    list('Added steps', report.added),
    list('Moved steps', report.moved),
    list('Reordered steps', report.reordered),
  ].join('\n');
};
