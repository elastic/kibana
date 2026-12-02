/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Trail, TrailNode } from '@kbn/alertzero-common';
import { ASIDE_GAP, layoutGraph } from '@kbn/alertzero-graph';
import {
  MAX_VISIBLE_ALERT_ROWS,
  TRAIL_RANK_SEPARATION,
  getInitialFitNodeIds,
  getTrailNodeSize,
  getVisibleAlerts,
  shortenAlertId,
  toCanvas,
} from './trail_view_model';
import { INITIAL_FIT_NODE_COUNT } from './trail_start_view';
import {
  alertRef,
  alertsNode,
  batchNode,
  classificationNode,
  connect,
  connectLinks,
  creationNode,
  creationTrail,
  decisionNode,
  edge,
  evidenceNode,
  forkedTrail,
  investigationNode,
  outcomeNode,
  proposalNode,
  recordedInvestigationNode,
  reviewNode,
  ruleNode,
  twoCandidateTrail,
  withEvidenceNote,
} from './__fixtures__/trail_fixtures';

const canvasNode = (data: TrailNode) =>
  toCanvas({ batchExecutionId: 'batch', nodes: [data], edges: [] }).nodes[0];

describe('toCanvas', () => {
  it('maps trail edges to canvas edges keeping their state', () => {
    const { edges } = toCanvas(forkedTrail());

    expect(edges).toHaveLength(forkedTrail().edges.length);
    const opened = 'connector:opened:investigation:inv-1:proposal:prop-1';
    // The server draws a link into an in-progress node solid: it is completed.
    expect(edges).toContainEqual({
      id: `investigation:inv-1--opened--${opened}`,
      source: 'investigation:inv-1',
      target: opened,
      state: 'completed',
      showArrow: false,
    });
    expect(edges).toContainEqual({
      id: `${opened}--opened--proposal:prop-1`,
      source: opened,
      target: 'proposal:prop-1',
      state: 'completed',
      showArrow: true,
    });
    expect(
      edges.find(
        ({ source, target }) =>
          source === 'alerts' && target === 'connector:triaged_in:alerts:batch'
      )
    ).toEqual(expect.objectContaining({ state: 'completed' }));
  });

  it('keeps the state of every edge, the pending and skipped ones the canvas still supports', () => {
    const trail: Trail = {
      batchExecutionId: 'batch',
      nodes: [alertsNode(), batchNode(), classificationNode([alertRef('a1')])],
      edges: [
        edge('alerts', 'triaged_in', 'batch', 'pending'),
        edge('batch', 'classified_as', 'class:false_positive', 'skipped'),
      ],
    };

    expect(toCanvas(trail).edges.map(({ state }) => state)).toEqual(['pending', 'skipped']);
  });

  it('toCanvas does not set edge labels', () => {
    const { edges } = toCanvas(forkedTrail());

    expect(edges.length).toBeGreaterThan(0);
    edges.forEach((canvasEdge) => {
      expect(canvasEdge.label).toBeUndefined();
      expect(Object.keys(canvasEdge)).not.toContain('label');
    });
  });

  it('toCanvas sets showArrow false on edges that end at a connector and not on the others', () => {
    const trail = forkedTrail();
    const connectorIds = new Set(
      trail.nodes.filter(({ type }) => type === 'connector').map(({ id }) => id)
    );
    const { edges } = toCanvas(trail);
    const intoConnector = edges.filter(({ target }) => connectorIds.has(target));
    const outOfConnector = edges.filter(({ source }) => connectorIds.has(source));

    expect(intoConnector.length).toBe(connectorIds.size);
    expect(outOfConnector.length).toBe(connectorIds.size);
    intoConnector.forEach(({ showArrow }) => expect(showArrow).toBe(false));
    outOfConnector.forEach(({ showArrow }) => expect(showArrow).toBe(true));
  });

  it('toCanvas keeps the arrow on an edge between two plain nodes', () => {
    const trail: Trail = {
      batchExecutionId: 'batch',
      nodes: [alertsNode(), batchNode()],
      edges: [edge('alerts', 'triaged_in', 'batch')],
    };

    expect(toCanvas(trail).edges.map(({ showArrow }) => showArrow)).toEqual([true]);
  });

  it('keeps one canvas node per trail node with the trail node as its data', () => {
    const trail = forkedTrail();
    const { nodes } = toCanvas(trail);

    expect(nodes.map(({ id }) => id)).toEqual(trail.nodes.map(({ id }) => id));
    expect(nodes[0]).toEqual({ id: 'rule', type: 'detection_rule', data: trail.nodes[0] });
    expect(nodes[1]).toEqual({ id: 'alerts', type: 'alerts', data: trail.nodes[1] });
  });

  describe('highlightedNodeIds', () => {
    const originIds = (trail: Trail): string[] =>
      trail.nodes.filter(({ type }) => type === 'alerts').map(({ id }) => id);

    it('is the id of the alerts node only for a focus trail with a full chain', () => {
      const trail = forkedTrail('a1');

      expect(toCanvas(trail).highlightedNodeIds).toEqual(['alerts']);
      expect(toCanvas(trail).highlightedNodeIds).toEqual(originIds(trail));
    });

    it('is the id of the alerts node only for a batch trail without a focus alert', () => {
      expect(toCanvas(forkedTrail()).highlightedNodeIds).toEqual(['alerts']);
      expect(toCanvas(twoCandidateTrail()).highlightedNodeIds).toEqual(['alerts']);
    });

    it('does not depend on the focus alert', () => {
      const ids = [undefined, 'a1', 'a3', 'a4', 'ghost'].map(
        (focus) => toCanvas(forkedTrail(focus)).highlightedNodeIds
      );

      ids.forEach((highlighted) => expect(highlighted).toEqual(['alerts']));
    });

    it('names no rule, connector or step node, so no edge is highlighted', () => {
      const { highlightedNodeIds } = toCanvas(forkedTrail('a1'));

      expect(highlightedNodeIds).not.toContain('rule');
      expect(highlightedNodeIds.some((id) => id.startsWith('connector:'))).toBe(false);
    });

    it('lists the ids of the alerts nodes in trail order and is empty without one', () => {
      const first = alertsNode();
      const second = alertsNode({ id: 'alerts-2' });
      const trail: Trail = {
        batchExecutionId: 'batch-exec-1',
        nodes: [first, batchNode(), second],
        edges: [],
      };

      expect(toCanvas(trail).highlightedNodeIds).toEqual(['alerts', 'alerts-2']);
      expect(toCanvas({ ...trail, nodes: [batchNode()] }).highlightedNodeIds).toEqual([]);
    });
  });

  it('toCanvas keeps connector nodes and edges in the canvas data', () => {
    const trail = forkedTrail('a1');
    const { nodes, edges } = toCanvas(trail);

    const connectors = nodes.filter(({ type }) => type === 'connector');
    expect(connectors.length).toBeGreaterThan(0);
    expect(connectors).toHaveLength(trail.nodes.filter(({ type }) => type === 'connector').length);
    connectors.forEach(({ id, data }) => {
      expect(data).toBe(trail.nodes.find((node) => node.id === id));
    });
    expect(edges.map(({ id }) => id)).toEqual(trail.edges.map(({ id }) => id));
    // Every canvas edge has a connector at exactly one end.
    const connectorIds = new Set(connectors.map(({ id }) => id));
    edges.forEach(({ source, target }) =>
      expect([connectorIds.has(source), connectorIds.has(target)].filter(Boolean)).toHaveLength(1)
    );
  });

  it('handles a trail with only the alerts and the batch', () => {
    const trail: Trail = {
      batchExecutionId: 'batch-exec-1',
      focusAlertId: 'a1',
      nodes: [alertsNode(), batchNode({ status: 'in_progress' })],
      edges: [edge('alerts', 'triaged_in', 'batch', 'pending')],
    };
    const { nodes, edges, highlightedNodeIds } = toCanvas(trail);

    expect(nodes).toHaveLength(2);
    expect(edges).toHaveLength(1);
    expect(highlightedNodeIds).toEqual(['alerts']);
  });
});

describe('toCanvas of an evidence note', () => {
  const noteTrail = (): Trail => withEvidenceNote(forkedTrail('a1'));

  it('makes the evidence node a side note of the source of its context edge', () => {
    const { nodes } = toCanvas(noteTrail());

    expect(nodes.find(({ id }) => id === 'evidence')?.asideOf).toBe('batch');
  });

  it('follows the context edge, not a node id', () => {
    const trail = noteTrail();
    const moved: Trail = {
      ...trail,
      edges: trail.edges.map((candidate) =>
        candidate.kind === 'context' ? { ...candidate, source: 'alerts' } : candidate
      ),
    };

    expect(toCanvas(moved).nodes.find(({ id }) => id === 'evidence')?.asideOf).toBe('alerts');
  });

  it('sets no asideOf on any other node', () => {
    const { nodes } = toCanvas(noteTrail());

    nodes
      .filter(({ id }) => id !== 'evidence')
      .forEach((node) => expect(Object.keys(node)).not.toContain('asideOf'));
  });

  it('sets no asideOf on an evidence node without a context edge: it is laid out like any node', () => {
    const trail = noteTrail();
    const withoutEdge: Trail = {
      ...trail,
      edges: trail.edges.filter(({ kind }) => kind !== 'context'),
    };
    const evidence = toCanvas(withoutEdge).nodes.find(({ id }) => id === 'evidence');

    expect(evidence).toBeDefined();
    expect(Object.keys(evidence ?? {})).not.toContain('asideOf');
  });

  it('ignores a context edge that targets a node that is not the evidence note', () => {
    const trail = noteTrail();
    const stray: Trail = {
      ...trail,
      edges: [...trail.edges, edge('batch', 'context', 'alerts')],
    };

    const alerts = toCanvas(stray).nodes.find(({ id }) => id === 'alerts');

    expect(alerts).toBeDefined();
    expect(Object.keys(alerts ?? {})).not.toContain('asideOf');
  });

  it('passes the context edge through without an arrow and without a connector node', () => {
    const trail = noteTrail();
    const { edges } = toCanvas(trail);

    expect(edges.filter(({ target }) => target === 'evidence')).toEqual([
      {
        id: 'batch--context--evidence',
        source: 'batch',
        target: 'evidence',
        state: 'completed',
        showArrow: false,
      },
    ]);
    expect(trail.nodes.filter(({ type }) => type === 'connector')).toHaveLength(
      toCanvas(forkedTrail('a1')).nodes.filter(({ type }) => type === 'connector').length
    );
  });

  it('keeps the arrow of the edges between the batch and the classifications', () => {
    const { edges } = toCanvas(noteTrail());
    const intoBatchConnector = edges.filter(({ source }) =>
      source.startsWith('connector:classified_as:batch:')
    );

    expect(intoBatchConnector.length).toBeGreaterThan(0);
    intoBatchConnector.forEach(({ showArrow }) => expect(showArrow).toBe(true));
  });

  it('lays the note out centered above the batch, clear of every card', () => {
    const { nodes, edges } = toCanvas(noteTrail());
    const placed = layoutGraph(nodes, edges, {
      rankSeparation: TRAIL_RANK_SEPARATION,
      getNodeSize: (node) => getTrailNodeSize(node as (typeof nodes)[number]),
    });
    const rect = (id: string) => {
      const node = placed.find((candidate) => candidate.id === id);
      if (!node) throw new Error(`no node ${id}`);
      const { width, height } = getTrailNodeSize(node as (typeof nodes)[number]);
      return { x: node.position.x, y: node.position.y, width, height };
    };
    const [note, batch] = [rect('evidence'), rect('batch')];

    expect(note.x + note.width / 2).toBe(batch.x + batch.width / 2);
    expect(note.y + note.height + ASIDE_GAP).toBeLessThanOrEqual(batch.y);
    placed
      .filter(({ id }) => id !== 'evidence')
      .forEach(({ id }) => {
        const other = rect(id);
        const overlaps =
          note.x < other.x + other.width &&
          other.x < note.x + note.width &&
          note.y < other.y + other.height &&
          other.y < note.y + note.height;
        expect(overlaps).toBe(false);
      });
  });

  it('moves no other node: they sit where they would without the note', () => {
    const [withNote, without] = [noteTrail(), forkedTrail('a1')].map((trail) => {
      const { nodes, edges } = toCanvas(trail);
      return layoutGraph(nodes, edges, {
        rankSeparation: TRAIL_RANK_SEPARATION,
        getNodeSize: (node) => getTrailNodeSize(node as (typeof nodes)[number]),
      });
    });

    without.forEach(({ id, position }) =>
      expect(withNote.find((node) => node.id === id)?.position).toEqual(position)
    );
  });
});

describe('getTrailNodeSize', () => {
  const groupNode = (count: number) =>
    canvasNode(
      classificationNode(
        Array.from({ length: count }, (_, index) => alertRef(`alert-${index}`)),
        {}
      )
    );

  it('depends only on node data', () => {
    const first = getTrailNodeSize(groupNode(3));
    const second = getTrailNodeSize({ ...groupNode(3), id: 'another-id', type: 'other-type' });

    expect(second).toEqual(first);
    expect(getTrailNodeSize(groupNode(3))).toEqual(first);
  });

  it('a connector node is 220x72 regardless of its details', () => {
    const { node } = connect('alerts', 'triaged_in', 'batch');
    const sizeOf = (data: TrailNode) => getTrailNodeSize(canvasNode(data));

    expect(sizeOf(node)).toEqual({ width: 220, height: 72 });
    [
      { ...node, status: 'skipped' },
      { ...node, title: 'A much, much longer server title than any pill could show' },
      {
        ...node,
        details: { ...node.details, linkKind: 'classified_as', connectorKind: 'verdict' },
      },
      {
        ...node,
        details: { ...node.details, sourceId: 'x'.repeat(300), targetId: 'y'.repeat(300) },
      },
      { ...node, details: { ...node.details, linkKind: 'unknown_kind' } },
    ].forEach((variant) =>
      expect(sizeOf(variant as TrailNode)).toEqual({ width: 220, height: 72 })
    );
  });

  it('grows with the alert count up to the maximum rows and no further', () => {
    const heights = [1, 2, 3, 4, 5, 6, 12, 100].map(
      (count) => getTrailNodeSize(groupNode(count)).height
    );

    expect(MAX_VISIBLE_ALERT_ROWS).toBe(5);
    expect(heights.slice(0, 5)).toEqual([...heights.slice(0, 5)].sort((a, b) => a - b));
    expect(new Set(heights.slice(0, 5)).size).toBe(5);
    expect(heights.slice(4)).toEqual([heights[4], heights[4], heights[4], heights[4]]);
  });

  it('gives every node type a positive size and decision cards a taller frame than verdict cards', () => {
    const sizes = toCanvas(forkedTrail()).nodes.map((node) => getTrailNodeSize(node));

    sizes.forEach(({ width, height }) => {
      expect(width).toBeGreaterThan(0);
      expect(height).toBeGreaterThan(0);
    });
    expect(getTrailNodeSize(canvasNode(decisionNode('k', [alertRef('a')]))).height).toBeGreaterThan(
      getTrailNodeSize(canvasNode(classificationNode([alertRef('a')]))).height
    );
    expect(getTrailNodeSize(canvasNode(proposalNode('p'))).height).toBeGreaterThan(0);
  });
});

describe('getTrailNodeSize of a card', () => {
  const sizeOf = (data: TrailNode) => getTrailNodeSize(canvasNode(data));
  const proposalWith = (details: Partial<Extract<TrailNode, { type: 'proposal' }>['details']>) =>
    proposalNode('p', {
      details: { proposalId: 'p', rootProposalId: 'p', ...details },
    });

  // Height = header 60 + 2 card borders + a 1 px line and 60 px per row of the two-column grid.
  it.each<[string, TrailNode, number]>([
    ['detection_rule (2 cells, 1 row)', ruleNode(), 60 + 2 + 1 + 60],
    ['alerts (3 cells, 2 rows)', alertsNode(), 60 + 2 + 1 + 2 * 60],
    ['triage_batch (4 cells, 2 rows)', batchNode(), 60 + 2 + 1 + 2 * 60],
    ['investigation (2 cells, 1 row)', investigationNode('i'), 60 + 2 + 1 + 60],
    ['proposal (4 cells, 2 rows)', proposalNode('p'), 60 + 2 + 1 + 2 * 60],
    ['review (1 cell, 1 row)', reviewNode('r'), 60 + 2 + 1 + 60],
    ['outcome (1 cell, 1 row)', outcomeNode('k', 'no_action'), 60 + 2 + 1 + 60],
  ])('the %s card is 300 wide and its height follows from its structure', (_name, node, height) => {
    expect(sizeOf(node)).toEqual({ width: 300, height });
  });

  describe('the investigation card', () => {
    // The grid (1 border + 1 row of 60) and, with an info line, a note (1 border + 24).
    it('is as tall as its grid alone when it recorded no entities and no events', () => {
      expect(sizeOf(investigationNode('i'))).toEqual({ width: 300, height: 60 + 2 + 1 + 60 });
    });

    it('is taller by one note line when it has an info line', () => {
      expect(sizeOf(recordedInvestigationNode('i'))).toEqual({
        width: 300,
        height: 60 + 2 + 1 + 60 + 1 + 24,
      });
    });

    it('does not grow for a summary alone, for unreadable details, or when unavailable', () => {
      const base = sizeOf(investigationNode('i')).height;

      expect(sizeOf(investigationNode('i', { summary: 'A summary.' })).height).toBe(base);
      expect(
        sizeOf(
          investigationNode('i', { detailsUnavailableReason: 'investigation_details_unreadable' })
        ).height
      ).toBe(base);
      expect(sizeOf(recordedInvestigationNode('i', {}, { status: 'unavailable' })).height).toBe(
        base
      );
    });
  });

  describe('the evidence note', () => {
    // A compact card: 260 wide, the header, the prevalence line (1 border + 24) and no details grid.
    it('is 260 wide and as tall as its header and its prevalence line', () => {
      expect(sizeOf(evidenceNode())).toEqual({ width: 260, height: 60 + 2 + 1 + 24 });
    });

    it('is narrower than a step card', () => {
      expect(sizeOf(evidenceNode()).width).toBeLessThan(sizeOf(batchNode()).width);
    });

    it('is the header alone without a prevalence', () => {
      const node = evidenceNode();

      expect(sizeOf({ ...node, details: { alerts: [], alertCount: 0 } })).toEqual({
        width: 260,
        height: 60 + 2,
      });
    });

    it('is the header and the reason line when unavailable, with no prevalence line', () => {
      const node = evidenceNode({
        status: 'unavailable',
        unavailableReason: 'evidence_unreadable',
      });

      expect(sizeOf(node)).toEqual({ width: 260, height: 60 + 2 + 32 });
    });

    it('is the header alone when unavailable without a reason', () => {
      expect(sizeOf(evidenceNode({ status: 'unavailable' }))).toEqual({
        width: 260,
        height: 60 + 2,
      });
    });
  });

  // Group card = header 60 + 2 borders + body (1 line + 16 padding + 28 actions [+ 20 text]) + 36 per row.
  it.each<[string, number, number]>([
    ['one alert', 1, 107 + 36],
    ['three alerts', 3, 107 + 3 * 36],
    ['five alerts', 5, 107 + 5 * 36],
    ['twelve alerts: only five rows', 12, 107 + 5 * 36],
  ])('a classification card with %s', (_name, count, height) => {
    const refs = Array.from({ length: count }, (_, index) => alertRef(`a${index}`));

    expect(sizeOf(classificationNode(refs))).toEqual({ width: 300, height });
  });

  it('a decision card is the verdict card plus its 20 px explanation line', () => {
    const refs = [alertRef('a1'), alertRef('a2')];

    expect(sizeOf(decisionNode('k', refs)).height).toBe(
      sizeOf(classificationNode(refs)).height + 20
    );
  });

  it('an unavailable node with a reason adds the 32 px reason line, one without does not', () => {
    const base = sizeOf(investigationNode('i')).height;

    expect(sizeOf({ ...investigationNode('i'), status: 'unavailable' }).height).toBe(base);
    expect(
      sizeOf({
        ...investigationNode('i'),
        status: 'unavailable',
        unavailableReason: 'investigation_unreadable',
      }).height
    ).toBe(base + 32);
    expect(
      sizeOf({ ...investigationNode('i'), unavailableReason: 'ignored while available' }).height
    ).toBe(base);
  });

  it('a proposal reserves a 24 px line (and a 1 px border) for each note its data can show', () => {
    const base = sizeOf(proposalNode('p')).height;

    expect(sizeOf(proposalWith({ openedByEarlierBatch: true })).height).toBe(base + 1 + 24);
    expect(sizeOf(proposalWith({ otherAlertCount: 3 })).height).toBe(base + 1 + 24);
    expect(sizeOf({ ...proposalWith({}), status: 'pending_creation' }).height).toBe(base + 1 + 24);
    expect(
      sizeOf({
        ...proposalWith({ openedByEarlierBatch: true, otherAlertCount: 2 }),
        status: 'pending_creation',
      }).height
    ).toBe(base + 1 + 3 * 24);
  });

  it('reserves nothing for a pending proposal with an expiry: its past-expiry hint is in the cell', () => {
    const base = sizeOf(proposalNode('p')).height;

    expect(
      sizeOf(proposalWith({ proposalStatus: 'pending', expiresAt: '2000-01-01T00:00:00.000Z' }))
        .height
    ).toBe(base);
  });

  it('does not depend on the clock: a pending proposal has the same size before and after its expiry', () => {
    const past = proposalWith({ proposalStatus: 'pending', expiresAt: '2000-01-01T00:00:00.000Z' });
    const future = proposalWith({
      proposalStatus: 'pending',
      expiresAt: '2999-01-01T00:00:00.000Z',
    });

    expect(sizeOf(past)).toEqual(sizeOf(future));
  });

  it('does not depend on the status, the title, the id or the group alert list beyond its count', () => {
    const node = outcomeNode('k', 'awaiting_decision', 2);

    expect(sizeOf({ ...node, status: 'completed' })).toEqual(sizeOf(node));
    expect(sizeOf({ ...node, status: 'failed', title: 'Another title', id: 'other' })).toEqual(
      sizeOf(node)
    );
    const refs = [alertRef('a1'), alertRef('a2'), alertRef('a3')];
    expect(
      sizeOf(
        classificationNode(refs, {
          details: { verdict: 'false_positive', alertCount: 3, alerts: refs.slice(0, 1) },
        })
      )
    ).toEqual(sizeOf(classificationNode(refs)));
  });

  it('gives an unknown node type a header-only card', () => {
    expect(sizeOf({ ...alertsNode(), type: 'teleporter' } as unknown as TrailNode)).toEqual({
      width: 300,
      height: 62,
    });
  });
});

describe('the proposal creation card', () => {
  const sizeOf = (data: TrailNode) => getTrailNodeSize(canvasNode(data));

  it('is 300 x 183: the header, a border and two rows of the four cells of its details grid', () => {
    expect(sizeOf(creationNode('c1'))).toEqual({ width: 300, height: 60 + 2 + 1 + 2 * 60 });
  });

  it('is as tall as the triage run card, which also has four cells', () => {
    expect(sizeOf(creationNode('c1')).height).toBe(sizeOf(batchNode()).height);
  });

  it('adds the reason line of an unavailable creator and nothing else', () => {
    const available = sizeOf(creationNode('c1')).height;

    expect(
      sizeOf(creationNode('c1', { status: 'unavailable', unavailableReason: 'creation_not_found' }))
        .height
    ).toBe(available + 32);
  });

  it('does not depend on its status or on which details it has', () => {
    const bare = creationNode('c1', {
      status: 'in_progress',
      timestamp: undefined,
      details: {
        executionId: 'c1',
        workflowId: 'system-create-alertzero-proposal',
      },
    });

    expect(sizeOf(bare)).toEqual(sizeOf(creationNode('c1')));
  });
});

// The trails of the fixtures have a proposal waiting for a decision, which is a focus target of its own;
// the tests of the other initial views settle it, so that no proposal is in progress.
const settled = (trail: Trail): Trail => ({
  ...trail,
  nodes: trail.nodes.map((node) =>
    node.type === 'proposal' ? { ...node, status: 'completed' } : node
  ),
});
const settledForked = (focus?: string): Trail => settled(forkedTrail(focus));
const settledCreation = (focus?: string): Trail => settled(creationTrail(focus));

describe('a trail with a proposal creation node', () => {
  it('keeps the initial fit nodes of the trail it was added to, with and without a focus alert', () => {
    const withCreation = (focus?: string) => getInitialFitNodeIds(settledCreation(focus));
    const withoutCreation = (focus?: string): string[] => {
      const trail = settledCreation(focus);
      const creationIds = new Set(
        trail.nodes.flatMap((node) =>
          node.id === 'creation:creation-exec-1' ||
          (node.type === 'connector' && node.details.linkKind === 'created')
            ? [node.id]
            : []
        )
      );
      return getInitialFitNodeIds({
        ...trail,
        nodes: trail.nodes.filter(({ id }) => !creationIds.has(id)),
        edges: trail.edges.filter(
          ({ source, target }) => !creationIds.has(source) && !creationIds.has(target)
        ),
      });
    };

    expect(withCreation()).toEqual(withoutCreation());
    expect(withCreation('a1')).toEqual(withoutCreation('a1'));
    expect(withCreation('a1')).toEqual([
      'class:false_positive',
      'decision:fp-candidate',
      'investigation:inv-1',
    ]);
    expect(withCreation()).not.toContain('creation:creation-exec-1');
  });

  it('does not highlight the creator: only the alerts node is the origin', () => {
    expect(toCanvas(creationTrail()).highlightedNodeIds).toEqual(['alerts']);
  });

  it('draws no arrowhead into the connector of the created link and one into the proposal', () => {
    const { edges } = toCanvas(creationTrail());
    const connector = 'connector:created:creation:creation-exec-1:proposal:prop-1';

    expect(edges.find(({ target }) => target === connector)?.showArrow).toBe(false);
    expect(edges.find(({ source }) => source === connector)).toMatchObject({
      target: 'proposal:prop-1',
      showArrow: true,
    });
  });

  describe('laid out by the canvas', () => {
    const laidOut = () => {
      const { nodes, edges } = toCanvas(creationTrail());
      const placed = layoutGraph(nodes, edges, {
        rankSeparation: TRAIL_RANK_SEPARATION,
        getNodeSize: (node) => getTrailNodeSize(node as (typeof nodes)[number]),
      });
      const rect = (id: string) => {
        const node = placed.find((candidate) => candidate.id === id);
        if (!node) throw new Error(`no node ${id}`);
        const { width, height } = getTrailNodeSize(node as (typeof nodes)[number]);
        return { x: node.position.x, y: node.position.y, width, height };
      };
      return { rect };
    };

    it('puts the creator in the column just before the proposal, beside the Investigation', () => {
      const { rect } = laidOut();
      const [creation, proposal, investigation, rule] = [
        rect('creation:creation-exec-1'),
        rect('proposal:prop-1'),
        rect('investigation:inv-1'),
        rect('rule'),
      ];

      expect(creation.x).toBeLessThan(proposal.x);
      expect(creation.x).toBeGreaterThanOrEqual(investigation.x - 1);
      // Not at the far left, where the detection rule starts the trail.
      expect(creation.x).toBeGreaterThan(rule.x);
      expect(creation.x).toBe(investigation.x);
    });

    it('does not overlap the Investigation or any other card', () => {
      const { rect } = laidOut();
      const creation = rect('creation:creation-exec-1');
      const others = creationTrail().nodes.filter(({ id }) => id !== 'creation:creation-exec-1');

      for (const { id } of others) {
        const other = rect(id);
        const overlapsX =
          creation.x < other.x + other.width && other.x < creation.x + creation.width;
        const overlapsY =
          creation.y < other.y + other.height && other.y < creation.y + creation.height;
        expect(overlapsX && overlapsY).toBe(false);
      }
    });
  });
});

describe('getVisibleAlerts', () => {
  const refs = Array.from({ length: 8 }, (_, index) => alertRef(`a${index}`));

  it('lists at most the maximum rows, in order, when no alert has the focus', () => {
    expect(getVisibleAlerts(refs, 8).map(({ id }) => id)).toEqual(['a0', 'a1', 'a2', 'a3', 'a4']);
  });

  it('puts the focus alert first even when it is beyond the first rows', () => {
    const withFocus = refs.map((ref) => (ref.id === 'a7' ? { ...ref, isFocus: true } : ref));

    expect(getVisibleAlerts(withFocus, 8).map(({ id }) => id)).toEqual([
      'a7',
      'a0',
      'a1',
      'a2',
      'a3',
    ]);
  });

  it('never lists more than the group size or the alerts it was given', () => {
    expect(getVisibleAlerts(refs, 2)).toHaveLength(2);
    expect(getVisibleAlerts(refs.slice(0, 3), 9)).toHaveLength(3);
  });
});

describe('shortenAlertId', () => {
  it('keeps a short id and shortens a long one', () => {
    expect(shortenAlertId('abc')).toBe('abc');
    expect(shortenAlertId('0123456789abcdef0123')).toBe('01234567…');
  });
});

describe('getInitialFitNodeIds', () => {
  const firstSix = (trail: Trail): string[] => trail.nodes.slice(0, 6).map(({ id }) => id);

  it('is the first six nodes in trail order without a focus alert', () => {
    const trail = settledForked();

    expect(INITIAL_FIT_NODE_COUNT).toBe(6);
    expect(getInitialFitNodeIds(trail)).toEqual(firstSix(trail));
    expect(getInitialFitNodeIds(trail)).toHaveLength(6);
  });

  it('is the first six nodes of a trail as the server orders it: rule, alerts, batch and their connectors', () => {
    const trail = connectLinks({
      batchExecutionId: 'batch-exec-1',
      nodes: [ruleNode(), alertsNode(), batchNode(), classificationNode([alertRef('a1')])],
      edges: [
        edge('rule', 'raised', 'alerts'),
        edge('alerts', 'triaged_in', 'batch'),
        edge('batch', 'classified_as', 'class:false_positive'),
      ],
    });
    const connectors = trail.nodes.filter(({ type }) => type === 'connector');
    const [rule, alerts, batch, classification] = trail.nodes.filter(
      ({ type }) => type !== 'connector'
    );
    const ordered: Trail = {
      ...trail,
      nodes: [rule, alerts, connectors[1], batch, connectors[0], classification, connectors[2]],
    };

    expect(getInitialFitNodeIds(ordered)).toEqual(
      [rule, alerts, connectors[1], batch, connectors[0], classification].map(({ id }) => id)
    );
  });

  it('is every node of a trail shorter than six', () => {
    const trail: Trail = {
      batchExecutionId: 'batch',
      nodes: [ruleNode(), alertsNode()],
      edges: [],
    };

    expect(getInitialFitNodeIds(trail)).toEqual(['rule', 'alerts']);
    expect(getInitialFitNodeIds({ batchExecutionId: 'batch', nodes: [], edges: [] })).toEqual([]);
  });

  it("is the classification, decision and investigation of the focus alert's group", () => {
    expect(getInitialFitNodeIds(settledForked('a1'))).toEqual([
      'class:false_positive',
      'decision:fp-candidate',
      'investigation:inv-1',
    ]);
    expect(getInitialFitNodeIds(settledForked('a4'))).toEqual([
      'class:true_positive',
      'decision:tp',
      'investigation:inv-2',
    ]);
  });

  it('finds the focus alert by its id as well as by its isFocus flag', () => {
    const trail = settledForked('a3');
    const unflagged: Trail = {
      ...trail,
      nodes: trail.nodes.map((node) =>
        node.type === 'classification' || node.type === 'triage_decision'
          ? {
              ...node,
              details: {
                ...node.details,
                alerts: node.details.alerts.map((ref) => ({ ...ref, isFocus: false })),
              },
            }
          : node
      ) as TrailNode[],
    };

    expect(getInitialFitNodeIds(unflagged)).toEqual([
      'class:false_positive',
      'decision:fp-below',
      'investigation:inv-1',
    ]);
  });

  it('falls back to the first six when the focus alert is in no group', () => {
    const trail = settledForked('ghost');

    expect(getInitialFitNodeIds(trail)).toEqual(firstSix(trail));
  });

  it('keeps what exists of the focus group: no investigation when the decision records none', () => {
    const trail = settledForked('a4');
    const withoutRecord: Trail = {
      ...trail,
      nodes: trail.nodes.filter(({ id }) => id !== 'investigation:inv-2'),
      edges: trail.edges.filter(({ kind }) => kind !== 'recorded_in'),
    };

    expect(getInitialFitNodeIds(withoutRecord)).toEqual(['class:true_positive', 'decision:tp']);
  });

  describe('with an evidence note', () => {
    it('adds the note to the first six nodes, so it is not cut off above the batch', () => {
      const trail = withEvidenceNote(settledForked());
      const ids = getInitialFitNodeIds(trail);

      expect(ids).toContain('evidence');
      expect(ids).toContain('batch');
      expect(ids).toEqual(expect.arrayContaining(firstSix(settledForked())));
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('does not add the note to the focus group: the view stays centered on the group', () => {
      expect(getInitialFitNodeIds(withEvidenceNote(settledForked('a1')))).toEqual([
        'class:false_positive',
        'decision:fp-candidate',
        'investigation:inv-1',
      ]);
    });

    it('adds the note when the focus alert is in no group: the first six nodes are used', () => {
      const trail = withEvidenceNote(settledForked('ghost'));

      expect(getInitialFitNodeIds(trail)).toEqual(
        expect.arrayContaining([...firstSix(settledForked('ghost')), 'evidence'])
      );
    });

    it('adds an unavailable note too when there is no focus group: it is drawn', () => {
      const node = evidenceNode({
        status: 'unavailable',
        unavailableReason: 'evidence_unreadable',
      });

      expect(getInitialFitNodeIds(withEvidenceNote(settledForked(), node))).toContain('evidence');
      expect(getInitialFitNodeIds(withEvidenceNote(settledForked('a1'), node))).not.toContain(
        'evidence'
      );
    });

    it('lists the note once when the first six already hold it', () => {
      const trail = withEvidenceNote({
        batchExecutionId: 'batch',
        nodes: [alertsNode(), batchNode()],
        edges: [],
      });

      expect(getInitialFitNodeIds(trail)).toEqual(['alerts', 'batch', 'evidence']);
    });

    it('lists the note once on a trail in the order of the server, where the first six hold it', () => {
      const trail = withEvidenceNote(settledCreation());
      const ids = getInitialFitNodeIds(trail);

      expect(trail.nodes.slice(0, 6).map(({ id }) => id)).toContain('evidence');
      expect(ids.filter((id) => id === 'evidence')).toHaveLength(1);
      expect(ids).toEqual(trail.nodes.slice(0, 6).map(({ id }) => id));
    });

    it('is unchanged for a trail without a note', () => {
      expect(getInitialFitNodeIds(settledForked('a1'))).not.toContain('evidence');
    });
  });

  describe('with a proposal in progress', () => {
    const PIPELINE = [
      'investigation:inv-1',
      'creation:creation-exec-1',
      'proposal:prop-1',
      'review:review-exec-1',
    ];

    it("is the pipeline of the proposal of the focus alert's group, not the group", () => {
      expect(getInitialFitNodeIds(creationTrail('a1'))).toEqual(PIPELINE);
    });

    it('is the pipeline of the first proposal in progress without a focus alert', () => {
      expect(getInitialFitNodeIds(creationTrail())).toEqual(PIPELINE);
    });

    it('is the pipeline of the first proposal in progress when the focus alert is in no group', () => {
      expect(getInitialFitNodeIds(creationTrail('ghost'))).toEqual(PIPELINE);
    });

    it('leaves the evidence note out: the view stays centered on the pipeline', () => {
      expect(getInitialFitNodeIds(withEvidenceNote(creationTrail()))).toEqual(PIPELINE);
    });

    it('is the group of the focus alert when its own proposal is settled, whatever another one does', () => {
      const trail = forkedTrail('a4');

      expect(getInitialFitNodeIds(trail)).toEqual([
        'class:true_positive',
        'decision:tp',
        'investigation:inv-2',
      ]);
    });
  });

  it('never throws on nodes that are not what the types say', () => {
    const malformed = {
      batchExecutionId: 'batch',
      focusAlertId: 'a1',
      nodes: [
        { id: 'x', type: 'classification' },
        { id: 'y', type: 'triage_decision', details: { alerts: 'not a list' } },
        { id: 'z', type: 'mystery', details: null },
      ],
      edges: [{ id: 'e', source: 'x', target: 'nowhere' }],
    } as unknown as Trail;

    expect(() => getInitialFitNodeIds(malformed)).not.toThrow();
    expect(getInitialFitNodeIds(malformed)).toEqual(['x', 'y', 'z']);
  });
});

describe('the alignment of a trail laid out by the canvas', () => {
  // A straight trail with the real card heights: 123, 183, 183, 143, 163, 123 and 72 for the pills.
  it('centers every node of a straight chain on one line', () => {
    const chain = connectLinks({
      batchExecutionId: 'batch-exec-1',
      nodes: [
        ruleNode(),
        alertsNode(),
        batchNode(),
        classificationNode([alertRef('a1')]),
        decisionNode('k', [alertRef('a1')], { mode: 'mint' }),
        investigationNode('inv-1'),
      ],
      edges: [
        edge('rule', 'raised', 'alerts'),
        edge('alerts', 'triaged_in', 'batch'),
        edge('batch', 'classified_as', 'class:false_positive'),
        edge('class:false_positive', 'evaluated', 'decision:k'),
        edge('decision:k', 'recorded_in', 'investigation:inv-1'),
      ],
    });
    const { nodes, edges } = toCanvas(chain);

    const laidOut = layoutGraph(nodes, edges, {
      rankSeparation: TRAIL_RANK_SEPARATION,
      getNodeSize: (node) => getTrailNodeSize(node as (typeof nodes)[number]),
    });
    const heights = laidOut.map((node) => getTrailNodeSize(node as (typeof nodes)[number]).height);
    const centers = laidOut.map(({ position }, index) => position.y + heights[index] / 2);

    expect([...new Set(heights)].sort((a, b) => a - b)).toEqual([72, 123, 143, 163, 183]);
    expect(new Set(centers).size).toBe(1);
  });
});
