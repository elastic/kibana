/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationProposalSummary } from '../../../common/investigations/investigation';
import {
  buildHypothesisGraph,
  getHypothesisNodeId,
  getPathToNode,
  getWinningHypothesisIndex,
  HYPOTHESIS_TREE_NODE_IDS,
  sortProposals,
  type HypothesisTreeInput,
} from './build_hypothesis_graph';
import {
  HYPOTHESIS_TREE_ROW_GAP,
  HYPOTHESIS_TREE_SIBLING_GAP,
  layoutHypothesisGraph,
} from './layout_hypothesis_graph';

const proposal = (
  overrides: Partial<InvestigationProposalSummary> & Pick<InvestigationProposalSummary, 'id'>
): InvestigationProposalSummary => ({
  title: `Action ${overrides.id}`,
  comment: '',
  status: 'pending',
  impact: 'low',
  confidence: 'medium',
  created_at: '2026-07-28T14:00:00.000Z',
  ...overrides,
});

const completed: HypothesisTreeInput = {
  id: 'conv-1',
  title: 'Checkout latency spike',
  subjects: [
    {
      type: 'alert',
      id: 'alert-1',
      snapshot: { rule_name: 'Checkout latency' },
      created_at: '2026-07-28T14:00:00.000Z',
    },
  ],
  hypotheses: [
    { candidate: 'DNS failure', confidence: 0.1, status: 'dismissed' },
    { candidate: 'Pool exhaustion', confidence: 0.9, status: 'confirmed' },
    { candidate: 'Bad deploy', confidence: 0.6, status: 'confirmed' },
  ],
  conclusion: 'The pool was too small.',
  proposals: [proposal({ id: 'raise-pool', confidence: 'high' })],
  isRunning: false,
};

const kinds = (graph: ReturnType<typeof buildHypothesisGraph>) =>
  graph.nodes.map(({ data }) => data.kind);

describe('buildHypothesisGraph', () => {
  it('builds the full tree for a completed run', () => {
    const graph = buildHypothesisGraph(completed);

    expect(kinds(graph)).toEqual([
      'trigger',
      'hypotheses',
      'hypothesis',
      'hypothesis',
      'hypothesis',
      'conclusion',
      'actions',
    ]);
    // trigger→chip, chip→3 hypotheses, 3 hypotheses→conclusion, conclusion→actions
    expect(graph.edges).toHaveLength(8);
  });

  it('leads every hypothesis in the row to the conclusion, in ranked order', () => {
    const { edges } = buildHypothesisGraph({
      ...completed,
      hypotheses: [
        ...completed.hypotheses,
        { candidate: 'Bot traffic', confidence: 0.2, status: 'investigating' },
      ],
    });

    expect(
      edges
        .filter(({ target }) => target === HYPOTHESIS_TREE_NODE_IDS.conclusion)
        .map(({ source }) => source)
    ).toEqual([1, 2, 3, 0].map(getHypothesisNodeId));
  });

  it('hides the row behind the chip, which then leads to the conclusion on the happy path', () => {
    const graph = buildHypothesisGraph(completed, {
      isHypothesesHidden: true,
      isHypothesesExpanded: true,
    });

    expect(kinds(graph)).toEqual(['trigger', 'hypotheses', 'conclusion', 'actions']);
    expect(graph.nodes[1].data).toMatchObject({ kind: 'hypotheses', isRowShown: false });
    expect(graph.edges.filter(({ isHappyPath }) => isHappyPath).map(({ id }) => id)).toEqual([
      `${HYPOTHESIS_TREE_NODE_IDS.trigger}->${HYPOTHESIS_TREE_NODE_IDS.hypotheses}`,
      `${HYPOTHESIS_TREE_NODE_IDS.hypotheses}->${HYPOTHESIS_TREE_NODE_IDS.conclusion}`,
      `${HYPOTHESIS_TREE_NODE_IDS.conclusion}->${HYPOTHESIS_TREE_NODE_IDS.actions}`,
    ]);
  });

  it("gives the conclusion the winning hypothesis's confidence", () => {
    const conclusionData = (graph: ReturnType<typeof buildHypothesisGraph>) =>
      graph.nodes.find(({ data }) => data.kind === 'conclusion')?.data;

    expect(conclusionData(buildHypothesisGraph(completed))).toMatchObject({ confidence: 0.9 });
    expect(
      conclusionData(buildHypothesisGraph({ ...completed, hypotheses: [completed.hypotheses[0]] }))
    ).not.toHaveProperty('confidence');
  });

  it('puts the subjects and the title on the trigger node', () => {
    const trigger = buildHypothesisGraph(completed).nodes[0].data;

    expect(trigger).toEqual({
      kind: 'trigger',
      subjects: completed.subjects,
      title: 'Checkout latency spike',
    });
  });

  it('follows the highest-confidence confirmed hypothesis as the happy path', () => {
    const graph = buildHypothesisGraph(completed);

    expect(graph.edges.filter(({ isHappyPath }) => isHappyPath).map(({ id }) => id)).toEqual([
      `${HYPOTHESIS_TREE_NODE_IDS.trigger}->${HYPOTHESIS_TREE_NODE_IDS.hypotheses}`,
      `${HYPOTHESIS_TREE_NODE_IDS.hypotheses}->${getHypothesisNodeId(1)}`,
      `${getHypothesisNodeId(1)}->${HYPOTHESIS_TREE_NODE_IDS.conclusion}`,
      `${HYPOTHESIS_TREE_NODE_IDS.conclusion}->${HYPOTHESIS_TREE_NODE_IDS.actions}`,
    ]);
  });

  it('holds back the conclusion and actions while an agent is still working on it', () => {
    const graph = buildHypothesisGraph({ ...completed, isRunning: true });

    expect(kinds(graph)).not.toContain('conclusion');
    expect(kinds(graph)).not.toContain('actions');
    expect(graph.edges.some(({ isHappyPath }) => isHappyPath)).toBe(false);
  });

  it('feeds the actions from the hypotheses when there is no conclusion', () => {
    const graph = buildHypothesisGraph({ ...completed, conclusion: '   ' });

    expect(kinds(graph)).not.toContain('conclusion');
    expect(
      graph.edges.filter(({ target }) => target === HYPOTHESIS_TREE_NODE_IDS.actions)
    ).toHaveLength(3);
  });

  it('has no happy path when no hypothesis is confirmed', () => {
    const graph = buildHypothesisGraph({
      ...completed,
      hypotheses: completed.hypotheses.map((hypothesis) => ({
        ...hypothesis,
        status: 'dismissed' as const,
      })),
    });

    expect(graph.edges.some(({ isHappyPath }) => isHappyPath)).toBe(false);
  });

  it('leaves the actions out without proposals', () => {
    const graph = buildHypothesisGraph({ ...completed, proposals: [] });

    expect(kinds(graph)).not.toContain('actions');
  });

  describe('a long hypothesis row', () => {
    const many: HypothesisTreeInput = {
      ...completed,
      hypotheses: [
        { candidate: 'DNS failure', confidence: 0.05, status: 'dismissed' },
        { candidate: 'Stale cluster view', confidence: 0.1, status: 'dismissed' },
        { candidate: 'Stalled controller', confidence: 0.65, status: 'investigating' },
        { candidate: 'Credential rotation', confidence: 0.03, status: 'dismissed' },
        { candidate: 'Slow readiness', confidence: 0.05, status: 'dismissed' },
        { candidate: 'Scheduling problem', confidence: 0.02, status: 'dismissed' },
        { candidate: 'Disk pressure', confidence: 0.01, status: 'dismissed' },
      ],
    };
    const shownHypotheses = (graph: ReturnType<typeof buildHypothesisGraph>) =>
      graph.nodes.flatMap(({ data }) => (data.kind === 'hypothesis' ? [data.index] : []));

    it('shows the top hypotheses and a chip counting the rest, which leads on too', () => {
      const graph = buildHypothesisGraph(many);

      // Open first, then dismissed by confidence; ties keep the agent's order.
      expect(shownHypotheses(graph)).toEqual([2, 1, 0, 4, 3]);
      expect(graph.nodes.find(({ data }) => data.kind === 'moreHypotheses')?.data).toEqual({
        kind: 'moreHypotheses',
        hiddenCount: 2,
      });
      expect(graph.nodes[1].data).toMatchObject({ kind: 'hypotheses', isRowShown: true });
      expect(graph.edges.map(({ id }) => id)).toEqual(
        expect.arrayContaining([
          `${HYPOTHESIS_TREE_NODE_IDS.hypotheses}->${HYPOTHESIS_TREE_NODE_IDS.moreHypotheses}`,
          `${HYPOTHESIS_TREE_NODE_IDS.moreHypotheses}->${HYPOTHESIS_TREE_NODE_IDS.conclusion}`,
        ])
      );
    });

    it('shows only hypotheses when expanded', () => {
      const graph = buildHypothesisGraph(many, { isHypothesesExpanded: true });

      expect(shownHypotheses(graph)).toEqual([2, 1, 0, 4, 3, 5, 6]);
      expect(kinds(graph)).not.toContain('moreHypotheses');
    });

    it('never hides a confirmed hypothesis, so every one still leads to the conclusion', () => {
      const confirmed = { confidence: 0.5, status: 'confirmed' as const };
      const graph = buildHypothesisGraph({
        ...many,
        hypotheses: [
          ...many.hypotheses,
          ...['A', 'B', 'C', 'D', 'E', 'F'].map((candidate) => ({ candidate, ...confirmed })),
        ],
      });

      expect(shownHypotheses(graph)).toEqual([7, 8, 9, 10, 11, 12]);
    });

    it('folds away even a single hypothesis beyond the top ones, but not a row of five', () => {
      expect(
        buildHypothesisGraph({ ...many, hypotheses: many.hypotheses.slice(0, 6) }).nodes.find(
          ({ data }) => data.kind === 'moreHypotheses'
        )?.data
      ).toEqual({ kind: 'moreHypotheses', hiddenCount: 1 });
      expect(
        kinds(buildHypothesisGraph({ ...many, hypotheses: many.hypotheses.slice(0, 5) }))
      ).not.toContain('moreHypotheses');
    });
  });

  describe('a long list of proposed actions', () => {
    const confidences = ['low', 'high', 'medium', 'high', 'low'] as const;
    const many: HypothesisTreeInput = {
      ...completed,
      proposals: confidences.map((confidence, index) => proposal({ id: `p-${index}`, confidence })),
    };
    const actionsData = (graph: ReturnType<typeof buildHypothesisGraph>) =>
      graph.nodes.flatMap(({ data }) => (data.kind === 'actions' ? [data] : []))[0];

    it('shows the most confident ones and folds the rest', () => {
      const { proposals, shownCount, isCollapsible } = actionsData(buildHypothesisGraph(many));

      expect(proposals.slice(0, shownCount).map(({ id }) => id)).toEqual(['p-1', 'p-3', 'p-2']);
      expect(isCollapsible).toBe(true);
    });

    it('shows as many as revealed, up to every one, still able to fold them again', () => {
      const shown = (actionsShownCount: number) =>
        actionsData(buildHypothesisGraph(many, { actionsShownCount }));

      expect(shown(4)).toMatchObject({ shownCount: 4, isCollapsible: true });
      expect(shown(6)).toMatchObject({ shownCount: 5, isCollapsible: true });
    });

    it('folds away even a single action, but not a list of three', () => {
      expect(
        actionsData(buildHypothesisGraph({ ...many, proposals: many.proposals.slice(0, 4) }))
      ).toMatchObject({ shownCount: 3, isCollapsible: true });
      expect(
        actionsData(buildHypothesisGraph({ ...many, proposals: many.proposals.slice(0, 3) }))
      ).toMatchObject({ shownCount: 3, isCollapsible: false });
    });
  });
});

describe('sortProposals', () => {
  it('puts the highest confidence first, the oldest first within one, and drops superseded ones', () => {
    const sorted = sortProposals([
      proposal({ id: 'low', confidence: 'low' }),
      proposal({ id: 'high-new', confidence: 'high', created_at: '2026-07-28T15:00:00.000Z' }),
      proposal({ id: 'old-revision', confidence: 'high', status: 'superseded' }),
      proposal({ id: 'high-old', confidence: 'high', created_at: '2026-07-28T13:00:00.000Z' }),
      proposal({ id: 'medium', confidence: 'medium' }),
    ]);

    expect(sorted.map(({ id }) => id)).toEqual(['high-old', 'high-new', 'medium', 'low']);
  });
});

describe('getWinningHypothesisIndex', () => {
  it('returns -1 without a confirmed hypothesis', () => {
    expect(
      getWinningHypothesisIndex([{ candidate: 'x', confidence: 1, status: 'investigating' }])
    ).toBe(-1);
  });
});

describe('getPathToNode', () => {
  it('follows the happy path into the conclusion rather than every hypothesis', () => {
    const { edges } = buildHypothesisGraph(completed);

    const { nodeIds } = getPathToNode(edges, HYPOTHESIS_TREE_NODE_IDS.actions);

    expect([...nodeIds].sort()).toEqual(
      [
        HYPOTHESIS_TREE_NODE_IDS.actions,
        HYPOTHESIS_TREE_NODE_IDS.conclusion,
        getHypothesisNodeId(1),
        HYPOTHESIS_TREE_NODE_IDS.hypotheses,
        HYPOTHESIS_TREE_NODE_IDS.trigger,
      ].sort()
    );
  });

  it('follows every route when none of them is the happy path', () => {
    const { edges } = buildHypothesisGraph({ ...completed, hypotheses: [completed.hypotheses[0]] });

    const { nodeIds } = getPathToNode(edges, getHypothesisNodeId(0));

    expect(nodeIds).toEqual(
      new Set([
        getHypothesisNodeId(0),
        HYPOTHESIS_TREE_NODE_IDS.hypotheses,
        HYPOTHESIS_TREE_NODE_IDS.trigger,
      ])
    );
  });
});

describe('layoutHypothesisGraph', () => {
  const size = (width: number, height: number) => ({ width, height });

  it('stacks the rows on one centred spine and packs the hypothesis row edge to edge', () => {
    const graph = buildHypothesisGraph(completed);
    const positioned = layoutHypothesisGraph(graph, {
      [HYPOTHESIS_TREE_NODE_IDS.trigger]: size(320, 100),
      [HYPOTHESIS_TREE_NODE_IDS.hypotheses]: size(150, 80),
      [getHypothesisNodeId(0)]: size(296, 200),
      [getHypothesisNodeId(1)]: size(296, 240),
      [getHypothesisNodeId(2)]: size(296, 220),
    });
    const byId = new Map(positioned.map((node) => [node.id, node]));

    expect(byId.get(HYPOTHESIS_TREE_NODE_IDS.trigger)?.position).toEqual({ x: -160, y: 0 });
    // The chip hugs its content, so it is centred by its measured width.
    expect(byId.get(HYPOTHESIS_TREE_NODE_IDS.hypotheses)?.position).toEqual({
      x: -75,
      y: 100 + HYPOTHESIS_TREE_ROW_GAP,
    });

    // The row is ranked: the confirmed 0.9 and 0.6 hypotheses come before the dismissed one.
    const rowWidth = 3 * 296 + 2 * HYPOTHESIS_TREE_SIBLING_GAP;
    const rowTop = 100 + 80 + 2 * HYPOTHESIS_TREE_ROW_GAP;
    expect(byId.get(getHypothesisNodeId(1))?.position).toEqual({ x: -rowWidth / 2, y: rowTop });
    // A shorter node sits on the middle of its row.
    expect(byId.get(getHypothesisNodeId(2))?.position).toEqual({
      x: -rowWidth / 2 + 296 + HYPOTHESIS_TREE_SIBLING_GAP,
      y: rowTop + 10,
    });

    // The conclusion row starts below the tallest hypothesis.
    expect(byId.get(HYPOTHESIS_TREE_NODE_IDS.conclusion)?.position.y).toBe(
      rowTop + 240 + HYPOTHESIS_TREE_ROW_GAP
    );
  });
});
