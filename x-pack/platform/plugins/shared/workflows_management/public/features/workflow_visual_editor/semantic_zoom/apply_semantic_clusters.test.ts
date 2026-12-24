/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Step, WorkflowYaml } from '@kbn/workflows';
import { applySemanticClusters, isVirtualSectionName } from './apply_semantic_clusters';
import type { TagId } from './tag_taxonomy';

const workflow = (steps: unknown) => ({ steps }) as unknown as WorkflowYaml;
const leaf = (name: string) => ({ name, type: 'console' });
const gate = (name: string, thenSteps: unknown[], elseSteps?: unknown[]) => ({
  name,
  type: 'if',
  condition: 'x',
  steps: thenSteps,
  ...(elseSteps ? { else: elseSteps } : {}),
});

// A step is tagged by the letter its name starts with: a_ → data_extraction, b_ → notification.
const tagOf = (step: Step): TagId => {
  if (step.name.startsWith('a')) return 'data_extraction';
  if (step.name.startsWith('b')) return 'notification';
  return 'other';
};
const describeCluster = () => 'described';

const run = (steps: unknown[], level: 0 | 1 | 2) =>
  applySemanticClusters({ workflow: workflow(steps), level, tagOf, describe: describeCluster });

const namesOf = (steps: ReadonlyArray<{ name: string }> | undefined) =>
  (steps ?? []).map((step) => step.name);

describe('applySemanticClusters', () => {
  it('level 0 returns the workflow untouched', () => {
    const input = workflow([leaf('a1'), leaf('a2')]);
    const view = applySemanticClusters({
      workflow: input,
      level: 0,
      tagOf,
      describe: describeCluster,
    });
    expect(view.workflow).toBe(input);
    expect(view.clusters).toEqual([]);
  });

  describe('level 1', () => {
    it('folds a run of adjacent same-tag steps and leaves a lone step', () => {
      const { workflow: out, clusters } = run(
        [leaf('a1'), leaf('a2'), leaf('a3'), leaf('b1'), leaf('a4')],
        1
      );
      expect(clusters).toHaveLength(1);
      expect(clusters[0]).toMatchObject({
        tag: 'data_extraction',
        memberNames: ['a1', 'a2', 'a3'],
        stepCount: 3,
      });
      expect(namesOf(out.steps)).toEqual([clusters[0].id, 'b1', 'a4']);
      expect(out.steps[0]).toMatchObject({
        type: 'section',
        title: 'Data extraction',
        description: 'described',
      });
      expect(isVirtualSectionName(clusters[0].id)).toBe(true);
    });

    it('does not group steps that are not next to each other', () => {
      const { clusters } = run([leaf('a1'), leaf('b1'), leaf('a2')], 1);
      expect(clusters).toEqual([]);
    });

    it('groups inside a branch and a loop body without touching the compound step', () => {
      const loop = { name: 'loop', type: 'foreach', foreach: 'x', steps: [leaf('b1'), leaf('b2')] };
      const { workflow: out, clusters } = run(
        [gate('g', [leaf('a1'), leaf('a2')], [leaf('b3'), leaf('b4')]), loop],
        1
      );
      expect(clusters.map((cluster) => cluster.memberNames)).toEqual([
        ['a1', 'a2'],
        ['b3', 'b4'],
        ['b1', 'b2'],
      ]);
      expect(namesOf(out.steps)).toEqual(['g', 'loop']);
    });

    it('leaves real sections alone and adds nothing inside them', () => {
      const real = { name: 'box', type: 'section', steps: [leaf('a1'), leaf('a2')] };
      const { workflow: out, clusters } = run([real, leaf('a3')], 1);
      expect(clusters).toEqual([]);
      expect(out.steps[0]).toBe(real);
    });

    it('does not change the input workflow', () => {
      const input = workflow([leaf('a1'), leaf('a2')]);
      const snapshot = JSON.stringify(input);
      applySemanticClusters({ workflow: input, level: 1, tagOf, describe: describeCluster });
      expect(JSON.stringify(input)).toBe(snapshot);
    });

    it('returns the same workflow object when nothing folds', () => {
      const input = workflow([leaf('a1'), leaf('b1')]);
      expect(
        applySemanticClusters({ workflow: input, level: 1, tagOf, describe: describeCluster })
          .workflow
      ).toBe(input);
    });

    it('gives the same cluster id for the same members', () => {
      const first = run([leaf('a1'), leaf('a2')], 1).clusters[0].id;
      const second = run([leaf('a1'), leaf('a2'), leaf('b1')], 1).clusters[0].id;
      expect(second).toBe(first);
    });
  });

  describe('level 2', () => {
    it('folds compound steps into a run by their dominant tag', () => {
      const first = gate('g1', [leaf('a1'), leaf('a2'), leaf('b1')]);
      const second = gate('g2', [leaf('a3')]);
      const { workflow: out, clusters } = run([first, second, leaf('b2')], 2);
      expect(clusters).toHaveLength(1);
      expect(clusters[0]).toMatchObject({
        tag: 'data_extraction',
        memberNames: ['g1', 'g2'],
        stepCount: 6,
      });
      expect(namesOf(out.steps)).toEqual([clusters[0].id, 'b2']);
    });

    it('folds a lone compound step that hides enough steps', () => {
      const big = gate('big', [leaf('a1'), leaf('a2'), leaf('a3'), leaf('a4')]);
      const small = gate('small', [leaf('b1')]);
      const { clusters } = run([big, leaf('c1'), small], 2);
      expect(clusters.map((cluster) => cluster.memberNames)).toEqual([['big']]);
    });

    it('looks inside a compound step it did not fold', () => {
      const wrapper = gate('wrapper', [leaf('a1'), leaf('a2'), leaf('b1')]);
      const { clusters } = run([wrapper, leaf('c1')], 2);
      expect(clusters.map((cluster) => cluster.memberNames)).toEqual([['a1', 'a2']]);
    });
  });
});
