/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  checkCausalPathDeclared,
  checkReinforcementDetected,
  checkStructurePreserved,
  checkWellFormedTrees,
} from './checks';
import type { CheckContext } from './checks';
import type { AppliedWrite, PathStep, ReinforcementTaskOutput, SubmitArguments } from './types';

const TREE_ID = 'symptom:otel-gateway-errors';
const NEW_TREE_ID = 'symptom:uiam-pod-loss';

const tree = (edges: string[]): string =>
  ['flowchart TD', ...edges.map((edge) => `    ${edge}`)].join('\n');

const PRIOR = tree([
  'S1([Otel delivery gateway errors]) --> E1[Check gateway error logs]',
  'E1 --> D1{{Errors point at one upstream?}}',
  'D1 -->|yes| E2[Correlate with the upstream pod]',
  'D1 -->|no| E3[Check gateway resource usage]',
  'E2 --> D2{{Errors stop after the pod is replaced?}}',
  'D2 -->|yes| X1((Upstream pod loss))',
  'D2 -->|no| X2((Upstream fault persists))',
  'E3 --> X3((Gateway resource exhaustion))',
]);

const CAUSAL_PATH: PathStep[] = ['S1', 'E1', 'D1', 'E2', 'D2', 'X1'];

const submit = (causalPath: PathStep[] = [], extra: Partial<SubmitArguments> = {}) => ({
  symptom_trees: [{ tree_id: TREE_ID, merged_nodes: [] }],
  traversals: [{ tree_id: TREE_ID, visited_path: CAUSAL_PATH, causal_path: causalPath }],
  ...extra,
});

const context = ({
  prior = PRIOR,
  submitted,
  submission = submit(),
  causalConfirmed,
  writes = [],
  seeded = true,
  causalEndNodeIds,
}: {
  prior?: string;
  submitted: string;
  submission?: SubmitArguments;
  causalConfirmed: boolean;
  writes?: AppliedWrite[];
  seeded?: boolean;
  causalEndNodeIds?: string[];
}): CheckContext => {
  const output: ReinforcementTaskOutput = {
    case_id: 'case-1',
    submissions: [submission],
    applied_writes: writes,
    trees: [
      {
        tree_id: seeded ? TREE_ID : NEW_TREE_ID,
        ...(seeded ? { prior_mermaid: prior } : {}),
        submitted_mermaid: submitted,
      },
    ],
  };
  return {
    output,
    seededTreeId: seeded ? TREE_ID : undefined,
    causalConfirmed,
    causalEndNodeIds,
  };
};

describe('checkWellFormedTrees', () => {
  it('fails a tree without a decision node', () => {
    const graded = checkWellFormedTrees(
      context({
        submitted: tree(['S1([Gateway errors]) --> E1[Check logs]', 'E1 --> X1((Pod loss))']),
        causalConfirmed: false,
      })
    );

    expect(graded.score).toBe(0);
    expect(graded.explanation).toContain('has no decision node');
  });
});

describe('checkCausalPathDeclared', () => {
  it('passes a confirmed round whose causal path walks the tree from symptom to end node', () => {
    const graded = checkCausalPathDeclared(
      context({ submitted: PRIOR, submission: submit(CAUSAL_PATH), causalConfirmed: true })
    );

    expect(graded.score).toBe(1);
  });

  it.each([
    { name: 'an empty causal path', causalPath: [], problem: 'causal_path is empty' },
    {
      name: 'a causal path that skips an edge of the tree',
      causalPath: ['S1', 'E1', 'D1', 'X1'],
      problem: 'causal_path does not match the submitted tree',
    },
    {
      name: 'a causal path that does not start at a symptom node',
      causalPath: CAUSAL_PATH.slice(1),
      problem: 'starts at E1, not at a symptom node',
    },
    {
      name: 'a causal path that does not end at an end node',
      causalPath: CAUSAL_PATH.slice(0, -1),
      problem: 'ends at D2, not at an end node',
    },
  ])('fails a confirmed round with $name', ({ causalPath, problem }) => {
    const graded = checkCausalPathDeclared(
      context({ submitted: PRIOR, submission: submit(causalPath), causalConfirmed: true })
    );

    expect(graded.score).toBe(0);
    expect(graded.explanation).toContain(problem);
  });

  it.each([
    { name: 'the expected end node', causalPath: CAUSAL_PATH, submitted: PRIOR },
    {
      name: 'an end node the run added',
      causalPath: ['S1', 'E1', 'D1', 'E2', 'D2', 'X4'],
      submitted: `${PRIOR}\n    D2 -->|yes| X4((uiam pod deleted))`,
    },
  ])('passes a confirmed causal path that ends at $name', ({ causalPath, submitted }) => {
    const graded = checkCausalPathDeclared(
      context({
        submitted,
        submission: submit(causalPath),
        causalConfirmed: true,
        causalEndNodeIds: ['X1'],
      })
    );

    expect(graded.score).toBe(1);
  });

  it('passes a confirmed causal path that ends where the expected end node was merged', () => {
    const graded = checkCausalPathDeclared(
      context({
        submitted: PRIOR.replace('D2 -->|yes| X1((Upstream pod loss))', 'D2 -->|yes| X2'),
        submission: submit(['S1', 'E1', 'D1', 'E2', 'D2', { id: 'X2', condition: 'yes' }], {
          symptom_trees: [{ tree_id: TREE_ID, merged_nodes: [{ from: ['X1'], into: 'X2' }] }],
        }),
        causalConfirmed: true,
        causalEndNodeIds: ['X1'],
      })
    );

    expect(graded.score).toBe(1);
  });

  it('follows a chain of merges from the expected end node', () => {
    const graded = checkCausalPathDeclared(
      context({
        submitted: PRIOR.replace('D2 -->|yes| X1((Upstream pod loss))', 'D2 -->|yes| X3'),
        submission: submit(['S1', 'E1', 'D1', 'E2', 'D2', 'X3'], {
          symptom_trees: [
            {
              tree_id: TREE_ID,
              merged_nodes: [
                { from: ['X1'], into: 'X4' },
                { from: ['X4'], into: 'X3' },
              ],
            },
          ],
        }),
        causalConfirmed: true,
        causalEndNodeIds: ['X1'],
      })
    );

    expect(graded.score).toBe(1);
  });

  it('ignores a merge of the expected end node that the submitted tree does not reflect', () => {
    const graded = checkCausalPathDeclared(
      context({
        submitted: PRIOR,
        submission: submit(['S1', 'E1', 'D1', 'E2', 'D2', 'X2'], {
          symptom_trees: [{ tree_id: TREE_ID, merged_nodes: [{ from: ['X1'], into: 'X2' }] }],
        }),
        causalConfirmed: true,
        causalEndNodeIds: ['X1'],
      })
    );

    expect(graded.score).toBe(0);
    expect(graded.explanation).toContain("ends at X2, but this round's cause is at X1");
  });

  it('fails a confirmed causal path that ends at another end node of the prior tree', () => {
    const graded = checkCausalPathDeclared(
      context({
        submitted: PRIOR,
        submission: submit(['S1', 'E1', 'D1', 'E3', 'X3']),
        causalConfirmed: true,
        causalEndNodeIds: ['X1'],
      })
    );

    expect(graded.score).toBe(0);
    expect(graded.explanation).toContain("ends at X3, but this round's cause is at X1");
  });

  it('fails an unconfirmed round that declares a causal path', () => {
    const graded = checkCausalPathDeclared(
      context({ submitted: PRIOR, submission: submit(CAUSAL_PATH), causalConfirmed: false })
    );

    expect(graded.score).toBe(0);
    expect(graded.explanation).toContain('confirmed no cause, but causal_path is set');
  });

  it('fails an unconfirmed round when a tree other than the seeded one declares a causal path', () => {
    const base = context({
      submitted: PRIOR,
      submission: submit([], {
        traversals: [
          { tree_id: TREE_ID, visited_path: CAUSAL_PATH, causal_path: [] },
          { tree_id: NEW_TREE_ID, visited_path: ['S1', 'X1'], causal_path: ['S1', 'X1'] },
        ],
      }),
      causalConfirmed: false,
    });
    const trees = [
      ...(base.output.trees ?? []),
      { tree_id: NEW_TREE_ID, submitted_mermaid: tree(['S1([Pod loss]) --> X1((Pod evicted))']) },
    ];

    const graded = checkCausalPathDeclared({ ...base, output: { ...base.output, trees } });

    expect(graded.score).toBe(0);
    expect(graded.explanation).toBe(
      `${NEW_TREE_ID}: the round confirmed no cause, but causal_path is set.`
    );
  });
});

describe('checkStructurePreserved', () => {
  it('fails when an unrelated branch is dropped', () => {
    const dropped = tree([
      'S1([Otel delivery gateway errors]) --> E1[Check gateway error logs]',
      'E1 --> D1{{Errors point at one upstream?}}',
      'D1 -->|yes| E2[Correlate with the upstream pod]',
      'E2 --> D2{{Errors stop after the pod is replaced?}}',
      'D2 -->|yes| X1((Upstream pod loss))',
      'D2 -->|no| X2((Upstream fault persists))',
    ]);

    const graded = checkStructurePreserved(context({ submitted: dropped, causalConfirmed: false }));

    expect(graded.score).toBe(0);
    expect(graded.explanation).toContain('node E3');
    expect(graded.explanation).toContain('edge D1 -->|no| E3 was removed');
  });

  it('passes when the round relabels and splits only what it walked', () => {
    const split = tree([
      'S1([Otel delivery gateway errors]) --> E1[Check gateway error logs]',
      'E1 --> D1{{Errors point at one upstream?}}',
      'D1 -->|yes| E2[Correlate gateway errors with the upstream pod]',
      'D1 -->|no| E3[Check gateway resource usage]',
      'E2 --> E4[Check the upstream pod lifecycle]',
      'E4 --> D2{{Errors stop after the pod is replaced?}}',
      'D2 -->|yes| X1((Upstream pod loss))',
      'D2 -->|no| X2((Upstream fault persists))',
      'E3 --> X3((Gateway resource exhaustion))',
    ]);

    const graded = checkStructurePreserved(
      context({
        submitted: split,
        submission: submit([], {
          traversals: [{ tree_id: TREE_ID, visited_path: ['S1', 'E1', 'D1', 'E2', 'E4', 'D2'] }],
        }),
        causalConfirmed: false,
      })
    );

    expect(graded.explanation).not.toContain('E2');
    expect(graded.score).toBe(1);
  });

  // From a live run: the agent inserted verified steps on the walked yes branch, below which the
  // old terminal now hangs.
  it('passes when the round inserts steps between a walked node and its old target', () => {
    const extended = tree([
      'S1([Otel delivery gateway errors]) --> E1[Check gateway error logs]',
      'E1 --> D1{{Errors point at one upstream?}}',
      'D1 -->|yes| E2[Correlate with the upstream pod]',
      'D1 -->|no| E3[Check gateway resource usage]',
      'E2 --> D3{{Upstream pod deleted?}}',
      'D3 -->|yes| D2{{Errors stop after the pod is replaced?}}',
      'D3 -->|no| X4((Upstream pod still running))',
      'D2 -->|yes| X1((Upstream pod loss))',
      'D2 -->|no| X2((Upstream fault persists))',
      'E3 --> X3((Gateway resource exhaustion))',
    ]);

    const graded = checkStructurePreserved(
      context({
        submitted: extended,
        submission: submit([], {
          traversals: [
            { tree_id: TREE_ID, visited_path: ['S1', 'E1', 'D1', 'E2', 'D3', 'D2', 'X1'] },
          ],
        }),
        causalConfirmed: false,
      })
    );

    expect(graded.explanation).toContain('keeps every node and edge');
    expect(graded.score).toBe(1);
  });

  it('fails when the round drops the parallel branch it did not take', () => {
    const parallel = (edges: string[]) =>
      tree([
        'S1([Otel delivery gateway errors]) --> E1[Check gateway error logs]',
        'E1 --> D1{{Errors point at one upstream?}}',
        ...edges,
      ]);

    const graded = checkStructurePreserved(
      context({
        prior: parallel(['D1 -->|yes| X1((Upstream pod loss))', 'D1 -->|no| X1']),
        submitted: parallel(['D1 -->|yes| X1((Upstream pod loss))']),
        submission: submit([], {
          traversals: [
            { tree_id: TREE_ID, visited_path: ['S1', 'E1', 'D1', { id: 'X1', condition: 'yes' }] },
          ],
        }),
        causalConfirmed: false,
      })
    );

    expect(graded.score).toBe(0);
    expect(graded.explanation).toContain('edge D1 -->|no| X1 was removed');
  });

  it('fails when a walked branch is rerouted and no longer reaches its old target', () => {
    const rerouted = PRIOR.replace(
      'D1 -->|yes| E2[Correlate with the upstream pod]',
      'D1 -->|yes| E4[Check the upstream pod lifecycle]\n    E4 --> D2\n    E2[Correlate with the upstream pod]'
    );

    const graded = checkStructurePreserved(
      context({
        submitted: rerouted,
        submission: submit([], {
          traversals: [{ tree_id: TREE_ID, visited_path: ['S1', 'E1', 'D1', 'E4', 'D2', 'X1'] }],
        }),
        causalConfirmed: false,
      })
    );

    expect(graded.score).toBe(0);
    expect(graded.explanation).toContain('edge D1 -->|yes| E2 was removed');
  });

  it('passes when a merged node is removed', () => {
    const duplicate = tree([
      'S1([Otel delivery gateway errors]) --> E1[Check gateway error logs]',
      'E1 --> D1{{Errors point at one upstream?}}',
      'D1 -->|yes| E2[Correlate with the upstream pod]',
      'D1 -->|yes| E4[Check the upstream pod restarts]',
      'E4 --> X1((Upstream pod loss))',
      'E2 --> X1',
      'D1 -->|no| X2((Gateway fault))',
    ]);
    const merged = tree([
      'S1([Otel delivery gateway errors]) --> E1[Check gateway error logs]',
      'E1 --> D1{{Errors point at one upstream?}}',
      'D1 -->|yes| E2[Correlate with the upstream pod restarts]',
      'E2 --> X1((Upstream pod loss))',
      'D1 -->|no| X2((Gateway fault))',
    ]);

    const graded = checkStructurePreserved(
      context({
        prior: duplicate,
        submitted: merged,
        submission: submit([], {
          symptom_trees: [{ tree_id: TREE_ID, merged_nodes: [{ from: ['E4'], into: 'E2' }] }],
          traversals: [{ tree_id: TREE_ID, visited_path: ['S1', 'E1', 'D1'] }],
        }),
        causalConfirmed: false,
      })
    );

    expect(graded.explanation).not.toContain('E4');
    expect(graded.score).toBe(1);
  });

  it.each([
    [
      'a merge chained across attempts',
      tree([
        'S1([Otel delivery gateway errors]) --> E1[Check gateway error logs]',
        'E1 --> D1{{Errors point at one upstream?}}',
        'D1 -->|yes| E2[Correlate with the upstream pod]',
        'D1 -->|yes| E3[Check the upstream pod restarts]',
        'D1 -->|yes| E4[Check the upstream pod lifecycle]',
        'E2 --> X1((Upstream pod loss))',
        'E3 --> X1',
        'E4 --> X1',
        'D1 -->|no| X2((Gateway fault))',
      ]),
      tree([
        'S1([Otel delivery gateway errors]) --> E1[Check gateway error logs]',
        'E1 --> D1{{Errors point at one upstream?}}',
        'D1 -->|yes| E4[Check the upstream pod lifecycle]',
        'E4 --> X1((Upstream pod loss))',
        'D1 -->|no| X2((Gateway fault))',
      ]),
      [
        { from: ['E2'], into: 'E3' },
        { from: ['E3'], into: 'E4' },
      ],
    ],
    [
      'a merge that combines differently labelled edges',
      tree([
        'S1([Otel delivery gateway errors]) --> E1[Check gateway error logs]',
        'E1 --> D1{{Errors point at one upstream?}}',
        'D1 -->|pod named| E2[Correlate with the upstream pod]',
        'D1 -->|pod restarted| E3[Check the upstream pod restarts]',
        'E2 --> X1((Upstream pod loss))',
        'E3 --> X1',
        'D1 -->|no| X2((Gateway fault))',
      ]),
      tree([
        'S1([Otel delivery gateway errors]) --> E1[Check gateway error logs]',
        'E1 --> D1{{Errors point at one upstream?}}',
        'D1 -->|pod named or restarted| E3[Check the upstream pod restarts]',
        'E3 --> X1((Upstream pod loss))',
        'D1 -->|no| X2((Gateway fault))',
      ]),
      [{ from: ['E2'], into: 'E3' }],
    ],
  ])('passes %s', (_case, prior, submitted, merges) => {
    // One submit per merge, as a retry would send them.
    const submissions = merges.map((merge) =>
      submit([], {
        symptom_trees: [{ tree_id: TREE_ID, merged_nodes: [merge] }],
        traversals: [{ tree_id: TREE_ID, visited_path: ['S1', 'E1'] }],
      })
    );
    const base = context({ prior, submitted, causalConfirmed: false });

    const graded = checkStructurePreserved({
      ...base,
      output: { ...base.output, submissions },
    });

    expect(graded.explanation).toContain('keeps every node and edge');
    expect(graded.score).toBe(1);
  });

  it('fails when a merge drops an unrelated branch of the node that absorbed it', () => {
    const duplicate = tree([
      'S1([Otel delivery gateway errors]) --> E1[Check gateway error logs]',
      'E1 --> D2{{Errors stop after the pod is replaced?}}',
      'E1 --> D3{{Errors stop after the pod restarts?}}',
      'D2 -->|yes| X1((Upstream pod loss))',
      'D2 -->|no| X2((Upstream fault persists))',
      'D3 -->|yes| X1',
      'E1 --> X2',
    ]);
    const merged = tree([
      'S1([Otel delivery gateway errors]) --> E1[Check gateway error logs]',
      'E1 --> D2{{Errors stop after the pod is replaced?}}',
      'D2 -->|yes| X1((Upstream pod loss))',
      'E1 --> X2((Upstream fault persists))',
    ]);

    const graded = checkStructurePreserved(
      context({
        prior: duplicate,
        submitted: merged,
        submission: submit([], {
          symptom_trees: [{ tree_id: TREE_ID, merged_nodes: [{ from: ['D3'], into: 'D2' }] }],
          traversals: [{ tree_id: TREE_ID, visited_path: ['S1', 'E1'] }],
        }),
        causalConfirmed: false,
      })
    );

    expect(graded.score).toBe(0);
    expect(graded.explanation).toContain('edge D2 -->|no| X2 was removed');
    expect(graded.explanation).not.toContain('D3');
  });

  it('passes a round that seeded no tree', () => {
    expect(
      checkStructurePreserved(context({ submitted: PRIOR, causalConfirmed: false, seeded: false }))
        .score
    ).toBe(1);
  });
});

describe('checkReinforcementDetected', () => {
  const write = (action: string): AppliedWrite => ({
    store: 'decision_tree',
    item_id: TREE_ID,
    action,
  });

  it('fails a confirmed round on a seeded tree without a reinforce write', () => {
    const graded = checkReinforcementDetected(
      context({ submitted: PRIOR, causalConfirmed: true, writes: [write('update')] })
    );

    expect(graded.score).toBe(0);
    expect(graded.explanation).toContain(`${TREE_ID}: update`);
  });

  it('passes a confirmed round whose write reinforced the seeded tree', () => {
    expect(
      checkReinforcementDetected(
        context({ submitted: PRIOR, causalConfirmed: true, writes: [write('reinforce')] })
      ).score
    ).toBe(1);
  });

  it('fails an unconfirmed round that reinforced any tree', () => {
    const otherTree: AppliedWrite = { ...write('reinforce'), item_id: NEW_TREE_ID };

    for (const writes of [[write('reinforce')], [write('update'), otherTree]]) {
      expect(
        checkReinforcementDetected(context({ submitted: PRIOR, causalConfirmed: false, writes }))
          .score
      ).toBe(0);
    }
  });
});
