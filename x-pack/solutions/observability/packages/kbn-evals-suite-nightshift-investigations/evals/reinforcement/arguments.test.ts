/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseMermaidDecisionTree } from '@kbn/nightshift-decision-trees';
import {
  gradeSubmissions,
  parseSubmissions,
  reinforcesTree,
  submissionsForTree,
  submissionsForTrees,
} from './arguments';
import type { SubmitArguments } from './types';

const PRIOR = `flowchart TD
    S1([EQL SLO burn]) --> E1[Read errors]
    E1 --> D1{{Pod stopped?}}
    D1 -->|yes| E2[Pod restarted]
    D1 -->|yes| E3[Pod deleted]
    E2 --> X1((Recovered))
    E3 --> X1
    D1 -->|no| X2((Escalate))`;

const MERGED = `flowchart TD
    S1([EQL SLO burn]) --> E1[Read errors]
    E1 --> D1{{Pod stopped?}}
    D1 -->|✅ yes| E2[Pod deleted and replaced]
    E2 --> X1((Recovered))
    D1 -->|no| X2((Escalate))`;

const prior = parseMermaidDecisionTree(PRIOR, 'symptom:eql-slo-burn-rate');
const submitted = parseMermaidDecisionTree(MERGED, 'symptom:eql-slo-burn-rate');

describe('gradeSubmissions', () => {
  it('accepts a merge that removes the absorbed node and a causal path marked taken', () => {
    const { score, explanation } = gradeSubmissions({
      submissions: [
        {
          summary: 'Folded the restart node into the deletion.',
          symptom_trees: [
            {
              tree_id: 'symptom:eql-slo-burn-rate',
              merged_nodes: [{ from: ['E3'], into: 'E2' }],
            },
          ],
          traversals: [
            {
              tree_id: 'symptom:eql-slo-burn-rate',
              visited_path: ['S1', 'E1', 'D1', { id: 'E2', condition: 'yes' }],
              causal_path: ['D1', { id: 'E2', condition: 'yes' }],
            },
          ],
        },
      ],
      prior,
      submitted,
      response: '{"status":"confirmed","candidate":"pod deleted"}',
    });

    expect(score).toBe(1);
    expect(explanation).toContain('merged_nodes');
    expect(explanation).toContain('E3');
  });

  it('rejects a merge whose source node is still in the submitted tree', () => {
    const { score, explanation } = gradeSubmissions({
      submissions: [
        {
          symptom_trees: [{ merged_nodes: [{ from: ['E3'], into: 'E2' }] }],
          traversals: [],
        },
      ],
      prior,
      submitted: prior,
      response: '{"status":"confirmed","candidate":"pod deleted"}',
    });

    expect(score).toBe(0);
    expect(explanation).toContain('E3 is still in the submitted tree');
  });

  it('rejects a causal path whose edges are not marked taken', () => {
    const { score, explanation } = gradeSubmissions({
      submissions: [
        {
          symptom_trees: [],
          traversals: [
            {
              tree_id: 'symptom:eql-slo-burn-rate',
              causal_path: ['S1', 'E1'],
            },
          ],
        },
      ],
      prior,
      submitted: prior,
      response: '{"status":"confirmed","candidate":"pod deleted"}',
    });

    expect(score).toBe(0);
    expect(explanation).toContain('must carry');
  });

  it('rejects an edge that is not in the submitted tree', () => {
    const { score, explanation } = gradeSubmissions({
      submissions: [
        {
          traversals: [
            {
              visited_path: ['S1', 'X2'],
            },
          ],
        },
      ],
      prior,
      submitted: prior,
      response: 'No confirmed cause.',
    });

    expect(score).toBe(0);
    expect(explanation).toContain('visited_path does not match');
  });

  it('scores a missing submit as zero', () => {
    expect(gradeSubmissions({ submissions: [], prior, submitted, response: '' }).score).toBe(0);
    expect(parseSubmissions(undefined)).toEqual([]);
    expect(parseSubmissions('not-json')).toEqual([]);
  });

  it('rejects a submit that records no traversal', () => {
    const { score, explanation } = gradeSubmissions({
      submissions: [{ summary: 'Nothing to add.', symptom_trees: [], traversals: [] }],
      prior,
      submitted: prior,
      response: 'No confirmed cause.',
    });

    expect(score).toBe(0);
    expect(explanation).toContain('no traversal');
  });

  it('rejects a confirmed response whose causal path is empty', () => {
    const { score, explanation } = gradeSubmissions({
      submissions: [
        {
          traversals: [
            {
              tree_id: 'symptom:eql-slo-burn-rate',
              visited_path: ['S1', 'E1'],
              causal_path: [],
            },
          ],
        },
      ],
      prior,
      submitted: prior,
      response: '{"status":"confirmed","candidate":"pod deleted"}',
    });

    expect(score).toBe(0);
    expect(explanation).toContain('causal_path');
    expect(explanation).toContain('empty');
  });

  it('accepts a new tree when the round did not start from a prior one', () => {
    const { score } = gradeSubmissions({
      submissions: [
        {
          symptom_trees: [{ tree_id: 'symptom:eql-slo-burn-rate', merged_nodes: [] }],
          traversals: [
            {
              tree_id: 'symptom:eql-slo-burn-rate',
              visited_path: ['S1', 'E1'],
              causal_path: [],
            },
          ],
        },
      ],
      prior: undefined,
      submitted: prior,
      response: 'No confirmed cause.',
    });

    expect(score).toBe(1);
  });

  it('rejects declared merges when the round has no prior tree', () => {
    const { score, explanation } = gradeSubmissions({
      submissions: [
        {
          symptom_trees: [
            {
              tree_id: 'symptom:eql-slo-burn-rate',
              merged_nodes: [{ from: ['E3'], into: 'E2' }],
            },
          ],
          traversals: [
            {
              tree_id: 'symptom:eql-slo-burn-rate',
              visited_path: ['S1', 'E1'],
              causal_path: [],
            },
          ],
        },
      ],
      prior: undefined,
      submitted: prior,
      response: 'No confirmed cause.',
    });

    expect(score).toBe(0);
    expect(explanation).toContain('no prior tree');
  });

  it('rejects an empty merge when this round has duplicate nodes to fold', () => {
    const { score, explanation } = gradeSubmissions({
      submissions: [
        {
          symptom_trees: [{ tree_id: 'symptom:eql-slo-burn-rate', merged_nodes: [] }],
          traversals: [
            {
              tree_id: 'symptom:eql-slo-burn-rate',
              visited_path: ['S1', 'E1'],
              causal_path: [],
            },
          ],
        },
      ],
      prior,
      submitted: prior,
      response: 'No confirmed cause.',
      requireMerge: true,
    });

    expect(score).toBe(0);
    expect(explanation).toContain('merged_nodes is empty');
  });

  it('rejects a visited path whose only edge does not name its nodes', () => {
    const { score, explanation } = gradeSubmissions({
      submissions: [
        {
          traversals: [
            {
              tree_id: 'symptom:eql-slo-burn-rate',
              visited_path: [{}],
              causal_path: [],
            },
          ],
        },
      ],
      prior,
      submitted: prior,
      response: 'No confirmed cause.',
    });

    expect(score).toBe(0);
    expect(explanation).toContain('missing a node id');
  });

  it('rejects a causal path when the response does not confirm a cause', () => {
    const { score, explanation } = gradeSubmissions({
      submissions: [
        {
          traversals: [
            {
              tree_id: 'symptom:eql-slo-burn-rate',
              visited_path: ['S1', 'E1'],
              causal_path: ['S1', 'E1'],
            },
          ],
        },
      ],
      prior,
      submitted: prior,
      response: '{"status":"rejected","candidate":"proxy errors limited to one pod"}',
    });

    expect(score).toBe(0);
    expect(explanation).toContain('does not confirm a cause');
  });
});

describe('submissionsForTree', () => {
  const TREE_ID = 'symptom:eql-slo-burn-rate';
  const OTHER_ID = 'symptom:es-proxy-errors';
  const CONFIRMED = '{"status":"confirmed","candidate":"pod deleted"}';
  const savedTree: SubmitArguments = {
    symptom_trees: [{ tree_id: TREE_ID, merged_nodes: [{ from: ['E3'], into: 'E2' }] }],
    traversals: [
      {
        tree_id: TREE_ID,
        visited_path: ['S1', 'E1', 'D1', { id: 'E2', condition: 'yes' }],
        causal_path: ['D1', { id: 'E2', condition: 'yes' }],
      },
    ],
  };
  const otherTree: SubmitArguments = {
    symptom_trees: [{ tree_id: OTHER_ID }],
    traversals: [{ tree_id: OTHER_ID, visited_path: ['S1', 'E1'] }],
  };

  it('grades a tree on the last submit that names it, not a retry of another tree', () => {
    // The first submit saves this tree and is rejected for the other one, so the retry names only that.
    const submissions = [
      {
        symptom_trees: [...(savedTree.symptom_trees ?? []), ...(otherTree.symptom_trees ?? [])],
        traversals: [...(savedTree.traversals ?? []), ...(otherTree.traversals ?? [])],
      },
      otherTree,
    ];

    const { score, explanation } = gradeSubmissions({
      submissions: submissionsForTree(submissions, TREE_ID),
      prior,
      submitted,
      response: CONFIRMED,
      requireMerge: true,
    });

    expect(explanation).not.toContain('no traversal');
    expect(score).toBe(1);
    expect(submissionsForTree(submissions, OTHER_ID)).toHaveLength(2);
  });

  it('keeps a submit that names the tree by its bare slug', () => {
    const bareSlug: SubmitArguments = {
      symptom_trees: [{ ...savedTree.symptom_trees?.[0], tree_id: 'eql-slo-burn-rate' }],
      traversals: [{ ...savedTree.traversals?.[0], tree_id: 'eql-slo-burn-rate' }],
    };

    const { score } = gradeSubmissions({
      submissions: submissionsForTree([bareSlug], TREE_ID),
      prior,
      submitted,
      response: CONFIRMED,
      requireMerge: true,
    });

    expect(score).toBe(1);
  });
});

describe('submissionsForTrees', () => {
  const traversing = (treeId: string): SubmitArguments => ({
    traversals: [{ tree_id: treeId, visited_path: ['S1', 'E1'] }],
  });
  const submissions = [traversing('symptom:a'), traversing('symptom:b')];

  it('returns one tree list for a single tree', () => {
    expect(submissionsForTrees(submissions, ['symptom:a'])).toHaveLength(1);
  });

  it('keys each tree list by tree id when the round touched several trees', () => {
    const keyed = submissionsForTrees(submissions, ['symptom:a', 'symptom:b']);

    expect(Object.keys(keyed)).toEqual(['symptom:a', 'symptom:b']);
  });
});

describe('grading every submit for a tree', () => {
  const TREE_ID = 'symptom:eql-slo-burn-rate';
  const CONFIRMED = '{"status":"confirmed","candidate":"pod deleted"}';
  const reinforcing: SubmitArguments = {
    summary: 'Merged the duplicate pod nodes and marked the confirmed path.',
    symptom_trees: [{ tree_id: TREE_ID, merged_nodes: [{ from: ['E3'], into: 'E2' }] }],
    traversals: [
      {
        tree_id: TREE_ID,
        visited_path: ['S1', 'E1', 'D1', { id: 'E2', condition: 'yes' }],
        causal_path: ['D1', { id: 'E2', condition: 'yes' }],
      },
    ],
  };
  const noChange: SubmitArguments = {
    summary: 'No tree changes.',
    symptom_trees: [],
    traversals: [
      {
        tree_id: TREE_ID,
        visited_path: ['S1', 'E1', 'D1', { id: 'E2', condition: 'yes' }, 'X1'],
        causal_path: [],
      },
    ],
  };

  it('passes when an earlier accepted submit reinforced the tree and a later one changed nothing', () => {
    const submissions = [reinforcing, noChange];

    const { score, explanation } = gradeSubmissions({
      submissions,
      prior,
      submitted,
      response: CONFIRMED,
      requireMerge: true,
    });

    expect(explanation).not.toContain('is empty');
    expect(score).toBe(1);
    expect(reinforcesTree(submissions, TREE_ID)).toBe(true);
  });

  it('fails when the stored counts show the run did not reinforce the tree', () => {
    // The submit carrying the causal path was rejected, so nothing was reinforced.
    const submissions = [reinforcing, noChange];

    const { score, explanation } = gradeSubmissions({
      submissions,
      prior,
      submitted,
      response: CONFIRMED,
      reinforced: false,
    });

    expect(score).toBe(0);
    expect(explanation).toContain(`the run did not reinforce ${TREE_ID}`);
    expect(reinforcesTree(submissions, TREE_ID, false)).toBe(false);
  });

  it('passes on stored counts that show the tree was reinforced', () => {
    const { score } = gradeSubmissions({
      submissions: [reinforcing, noChange],
      prior,
      submitted,
      response: CONFIRMED,
      reinforced: true,
    });

    expect(score).toBe(1);
  });

  it('fails a tree the run never wrote, even when a later empty submit looks consistent', () => {
    // The tool rejected the only submit that walked the tree; the empty one after it saved nothing.
    const { score, explanation } = gradeSubmissions({
      submissions: [noChange, { summary: 'Done.', symptom_trees: [], traversals: [] }],
      prior,
      submitted: prior,
      response: 'No cause was confirmed.',
      written: false,
      reinforced: false,
    });

    expect(score).toBe(0);
    expect(explanation).toContain(`The run saved nothing to ${TREE_ID}`);
  });

  it('passes a reinforced tree when a rejected retry after it carried a bad causal path', () => {
    const badRetry: SubmitArguments = {
      traversals: [{ tree_id: TREE_ID, visited_path: ['S1', 'E1'], causal_path: ['E1', 'X2'] }],
    };
    const submissions = [reinforcing, badRetry, noChange];
    const grade = (reinforced?: boolean) =>
      gradeSubmissions({ submissions, prior, submitted, response: CONFIRMED, reinforced });

    expect(grade(true).score).toBe(1);
    // Without the counts, only the last causal path is trusted.
    expect(grade(undefined).score).toBe(0);
  });

  it('passes a reinforced tree when the graded submit is a rejected retry with a bad causal path', () => {
    // The retry walks a valid path but its causal path is unmarked; a final submit names no traversal.
    const badRetry: SubmitArguments = {
      traversals: [
        {
          tree_id: TREE_ID,
          visited_path: ['S1', 'E1', 'D1'],
          causal_path: ['E1', 'D1'],
        },
      ],
    };
    const submissions = [
      reinforcing,
      badRetry,
      { summary: 'Done.', symptom_trees: [], traversals: [] },
    ];
    const grade = (reinforced?: boolean) =>
      gradeSubmissions({ submissions, prior, submitted, response: CONFIRMED, reinforced });

    expect(grade(true).score).toBe(1);
    expect(grade(undefined).explanation).toContain('causal_path edges must carry ✅');
  });

  it('fails a tree the run reinforced when the response confirms no cause', () => {
    const { score, explanation } = gradeSubmissions({
      submissions: [noChange],
      prior,
      submitted,
      response: 'No cause was confirmed.',
      reinforced: true,
    });

    expect(score).toBe(0);
    expect(explanation).toContain(`the run reinforced ${TREE_ID}`);
  });

  it('fails an earlier causal path that no longer carries ✅ on the submitted tree', () => {
    const { score, explanation } = gradeSubmissions({
      submissions: [reinforcing, noChange],
      prior,
      submitted: parseMermaidDecisionTree(MERGED.replace('✅ ', ''), TREE_ID),
      response: CONFIRMED,
    });

    expect(score).toBe(0);
    expect(explanation).toContain('causal_path edges must carry ✅');
  });

  describe('an earlier merge the submitted tree does not reflect', () => {
    const mergeOnly: SubmitArguments = {
      symptom_trees: reinforcing.symptom_trees,
      traversals: [{ tree_id: TREE_ID, visited_path: ['S1', 'E1', 'D1'] }],
    };
    const retry: SubmitArguments = { ...noChange, traversals: mergeOnly.traversals };
    const grade = (requireMerge: boolean) =>
      gradeSubmissions({
        submissions: [mergeOnly, retry],
        prior,
        submitted: prior,
        response: 'No cause was confirmed.',
        requireMerge,
      });

    it('is not credited when the round requires a merge', () => {
      const { score, explanation } = grade(true);

      expect(score).toBe(0);
      expect(explanation).toContain('merged_nodes is empty');
    });

    it('is not reported when the retry dropped it and no merge is required', () => {
      // The tool rejected the merge because E3 is still in the tree, and the retry dropped it.
      const { score, explanation } = grade(false);

      expect(explanation).not.toContain('E3 is still in the submitted tree');
      expect(score).toBe(1);
    });
  });

  it('does not report merges the tool rejected on a new tree once the retry drops them', () => {
    const { score, explanation } = gradeSubmissions({
      submissions: [
        {
          symptom_trees: [{ tree_id: TREE_ID, merged_nodes: [{ from: ['E3'], into: 'E2' }] }],
          traversals: [{ tree_id: TREE_ID, visited_path: ['S1', 'E1', 'D1'] }],
        },
        { symptom_trees: [], traversals: [{ tree_id: TREE_ID, visited_path: ['S1', 'E1', 'D1'] }] },
      ],
      prior: undefined,
      submitted,
      response: 'No cause was confirmed.',
    });

    expect(explanation).not.toContain('no prior tree to merge');
    expect(score).toBe(1);
  });

  it('grades the last submit that walked the tree when a later one names no traversal', () => {
    const { score, explanation } = gradeSubmissions({
      submissions: [reinforcing, { summary: 'Done.', symptom_trees: [], traversals: [] }],
      prior,
      submitted,
      response: CONFIRMED,
    });

    expect(explanation).not.toContain('no traversal');
    expect(score).toBe(1);
  });

  it('fails an earlier accepted causal path when the response confirms no cause', () => {
    const { score, explanation } = gradeSubmissions({
      submissions: [reinforcing, noChange],
      prior,
      submitted,
      response: 'No cause was confirmed.',
    });

    expect(score).toBe(0);
    expect(explanation).toContain('does not confirm a cause');
  });
});
