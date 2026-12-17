/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Trail, TrailAlertRef, TrailNode } from '@kbn/alertzero-common';
import { getPinnedPath, isPinnedPiece, keepOnlyPath, splitPinnedAlert } from './trail_pin';
import {
  PIN_ALERT_A,
  PIN_ALERT_B,
  PIN_CLASSIFICATION_ID,
  PIN_DECISION_ID,
  alertRef,
  batchNode,
  classificationNode,
  connect,
  creationNode,
  creationTrail,
  decisionNode,
  edge,
  forkedTrail,
  investigationNode,
  mixedDecisionTrail,
  twoAlertGroupTrail,
  twoCandidateTrail,
} from './__fixtures__/trail_fixtures';

const deepFreeze = <T>(value: T): T => {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
};

const nodeById = (trail: Trail, id: string): TrailNode | undefined =>
  trail.nodes.find((node) => node.id === id);

const nodeIdsOf = (trail: Trail): string[] => trail.nodes.map(({ id }) => id);
const edgeIdsOf = (trail: Trail): string[] => trail.edges.map(({ id }) => id);

/** The `source>target` pairs of the connector nodes of a link kind, in trail order. */
const connectorPairs = (trail: Trail, linkKind: string): string[] =>
  trail.nodes.flatMap((node) =>
    node.type === 'connector' && node.details.linkKind === linkKind
      ? [`${node.details.sourceId}>${node.details.targetId}`]
      : []
  );

const PIN = `${PIN_CLASSIFICATION_ID}#pin`;
const DECISION_PIN = `${PIN_DECISION_ID}#pin`;
const INVESTIGATION = 'investigation:inv-1';

describe('splitPinnedAlert', () => {
  describe('a classification and a decision that list two alerts, the second pinned', () => {
    const original = deepFreeze(twoAlertGroupTrail());
    const split = splitPinnedAlert(original, PIN_ALERT_B);

    it('replaces the classification by the pinned piece first and the rest with the original id', () => {
      const ids = nodeIdsOf(split);
      expect(ids.indexOf(PIN)).toBeGreaterThan(-1);
      expect(ids.indexOf(PIN_CLASSIFICATION_ID)).toBe(ids.indexOf(PIN) + 1);

      const pin = nodeById(split, PIN);
      const rest = nodeById(split, PIN_CLASSIFICATION_ID);
      expect(pin).toEqual({
        id: PIN,
        type: 'classification',
        status: 'completed',
        title: 'Classification',
        details: {
          verdict: 'false_positive',
          alertCount: 1,
          alerts: [alertRef(PIN_ALERT_B, 'false_positive', { confidence: 0.82, isFocus: true })],
          confidenceMin: 0.82,
          confidenceMax: 0.82,
        },
      });
      expect(rest).toEqual({
        id: PIN_CLASSIFICATION_ID,
        type: 'classification',
        status: 'completed',
        title: 'Classification',
        details: {
          verdict: 'false_positive',
          alertCount: 1,
          alerts: [alertRef(PIN_ALERT_A, 'false_positive', { confidence: 0.96 })],
          confidenceMin: 0.96,
          confidenceMax: 0.96,
        },
      });
    });

    it('splits the decision the same way and copies every other detail to both pieces', () => {
      const ids = nodeIdsOf(split);
      expect(ids.indexOf(PIN_DECISION_ID)).toBe(ids.indexOf(DECISION_PIN) + 1);

      expect(nodeById(split, DECISION_PIN)).toEqual({
        id: DECISION_PIN,
        type: 'triage_decision',
        status: 'completed',
        title: 'Decision',
        details: {
          outcome: 'proposal_candidate',
          alertCount: 1,
          alerts: [alertRef(PIN_ALERT_B, 'false_positive', { confidence: 0.82, isFocus: true })],
          groupId: 'false_positive|proposal_candidate|c62aae86|dfa9c463',
          mode: 'mint',
          confidenceFloor: 0.5,
          confidenceMin: 0.82,
          proposalId: 'prop-1',
        },
      });
      expect(nodeById(split, PIN_DECISION_ID)).toEqual({
        id: PIN_DECISION_ID,
        type: 'triage_decision',
        status: 'completed',
        title: 'Decision',
        details: {
          outcome: 'proposal_candidate',
          alertCount: 1,
          alerts: [alertRef(PIN_ALERT_A, 'false_positive', { confidence: 0.96 })],
          groupId: 'false_positive|proposal_candidate|c62aae86|dfa9c463',
          mode: 'mint',
          confidenceFloor: 0.5,
          confidenceMin: 0.96,
          proposalId: 'prop-1',
        },
      });
    });

    it('joins the batch to both classification pieces, the pinned piece first', () => {
      expect(connectorPairs(split, 'classified_as')).toEqual([
        `batch>${PIN}`,
        `batch>${PIN_CLASSIFICATION_ID}`,
      ]);
    });

    it('joins each classification piece to its own decision piece and to no other', () => {
      expect(connectorPairs(split, 'evaluated')).toEqual([
        `${PIN}>${DECISION_PIN}`,
        `${PIN_CLASSIFICATION_ID}>${PIN_DECISION_ID}`,
      ]);
    });

    it('joins both decision pieces to the one Investigation', () => {
      expect(connectorPairs(split, 'recorded_in')).toEqual([
        `${DECISION_PIN}>${INVESTIGATION}`,
        `${PIN_DECISION_ID}>${INVESTIGATION}`,
      ]);
    });

    it('draws a regenerated link as the server does: connector id, two edges, the link state', () => {
      const connectorId = `connector:evaluated:${PIN}:${DECISION_PIN}`;
      expect(nodeById(split, connectorId)).toEqual({
        id: connectorId,
        type: 'connector',
        status: 'completed',
        title: 'Connector',
        details: {
          connectorKind: 'verdict',
          linkKind: 'evaluated',
          sourceId: PIN,
          targetId: DECISION_PIN,
        },
      });
      expect(split.edges).toContainEqual({
        id: `${PIN}--evaluated--${connectorId}`,
        source: PIN,
        target: connectorId,
        kind: 'evaluated',
        state: 'completed',
      });
      expect(split.edges).toContainEqual({
        id: `${connectorId}--evaluated--${DECISION_PIN}`,
        source: connectorId,
        target: DECISION_PIN,
        kind: 'evaluated',
        state: 'completed',
      });
    });

    it('draws the link of the rest pieces under the id the original link had', () => {
      expect(
        nodeById(split, `connector:evaluated:${PIN_CLASSIFICATION_ID}:${PIN_DECISION_ID}`)
      ).toMatchObject({ details: { sourceId: PIN_CLASSIFICATION_ID, targetId: PIN_DECISION_ID } });
      expect(
        nodeById(split, `connector:evaluated:${PIN_CLASSIFICATION_ID}:${DECISION_PIN}`)
      ).toBeUndefined();
      expect(nodeById(split, `connector:evaluated:${PIN}:${PIN_DECISION_ID}`)).toBeUndefined();
    });

    it('keeps every other node and edge as it was, with the connectors of a regenerated link where the originals were', () => {
      expect(nodeIdsOf(split)).toEqual([
        'rule',
        'alerts',
        'connector:raised:rule:alerts',
        'batch',
        'connector:triaged_in:alerts:batch',
        'evidence',
        PIN,
        PIN_CLASSIFICATION_ID,
        `connector:classified_as:batch:${PIN}`,
        `connector:classified_as:batch:${PIN_CLASSIFICATION_ID}`,
        DECISION_PIN,
        PIN_DECISION_ID,
        `connector:evaluated:${PIN}:${DECISION_PIN}`,
        `connector:evaluated:${PIN_CLASSIFICATION_ID}:${PIN_DECISION_ID}`,
        INVESTIGATION,
        `connector:recorded_in:${DECISION_PIN}:${INVESTIGATION}`,
        `connector:recorded_in:${PIN_DECISION_ID}:${INVESTIGATION}`,
        'creation:creation-exec-1',
        'proposal:prop-1',
        `connector:opened:${INVESTIGATION}:proposal:prop-1`,
        'connector:created:creation:creation-exec-1:proposal:prop-1',
        'review:review-exec-1',
        'connector:reviewed_by:proposal:prop-1:review:review-exec-1',
      ]);

      ['rule', 'alerts', 'batch', 'evidence', INVESTIGATION, 'proposal:prop-1'].forEach((id) =>
        expect(nodeById(split, id)).toBe(nodeById(original, id))
      );
      expect(split.edges).toContainEqual({
        id: 'batch--context--evidence',
        source: 'batch',
        target: 'evidence',
        kind: 'context',
        state: 'completed',
      });
      expect(edgeIdsOf(split)).toEqual([
        'rule--raised--connector:raised:rule:alerts',
        'connector:raised:rule:alerts--raised--alerts',
        'alerts--triaged_in--connector:triaged_in:alerts:batch',
        'connector:triaged_in:alerts:batch--triaged_in--batch',
        `batch--classified_as--connector:classified_as:batch:${PIN}`,
        `connector:classified_as:batch:${PIN}--classified_as--${PIN}`,
        `batch--classified_as--connector:classified_as:batch:${PIN_CLASSIFICATION_ID}`,
        `connector:classified_as:batch:${PIN_CLASSIFICATION_ID}--classified_as--${PIN_CLASSIFICATION_ID}`,
        `${PIN}--evaluated--connector:evaluated:${PIN}:${DECISION_PIN}`,
        `connector:evaluated:${PIN}:${DECISION_PIN}--evaluated--${DECISION_PIN}`,
        `${PIN_CLASSIFICATION_ID}--evaluated--connector:evaluated:${PIN_CLASSIFICATION_ID}:${PIN_DECISION_ID}`,
        `connector:evaluated:${PIN_CLASSIFICATION_ID}:${PIN_DECISION_ID}--evaluated--${PIN_DECISION_ID}`,
        `${DECISION_PIN}--recorded_in--connector:recorded_in:${DECISION_PIN}:${INVESTIGATION}`,
        `connector:recorded_in:${DECISION_PIN}:${INVESTIGATION}--recorded_in--${INVESTIGATION}`,
        `${PIN_DECISION_ID}--recorded_in--connector:recorded_in:${PIN_DECISION_ID}:${INVESTIGATION}`,
        `connector:recorded_in:${PIN_DECISION_ID}:${INVESTIGATION}--recorded_in--${INVESTIGATION}`,
        `${INVESTIGATION}--opened--connector:opened:${INVESTIGATION}:proposal:prop-1`,
        `connector:opened:${INVESTIGATION}:proposal:prop-1--opened--proposal:prop-1`,
        'creation:creation-exec-1--created--connector:created:creation:creation-exec-1:proposal:prop-1',
        'connector:created:creation:creation-exec-1:proposal:prop-1--created--proposal:prop-1',
        'proposal:prop-1--reviewed_by--connector:reviewed_by:proposal:prop-1:review:review-exec-1',
        'connector:reviewed_by:proposal:prop-1:review:review-exec-1--reviewed_by--review:review-exec-1',
        'batch--context--evidence',
      ]);
    });

    it('keeps the trail fields', () => {
      expect(split.batchExecutionId).toBe(original.batchExecutionId);
      expect(split.focusAlertId).toBe(PIN_ALERT_B);
    });

    it('has unique node ids and unique edge ids', () => {
      expect(new Set(nodeIdsOf(split)).size).toBe(split.nodes.length);
      expect(new Set(edgeIdsOf(split)).size).toBe(split.edges.length);
    });

    it('has no edge to a node that is not there', () => {
      const ids = new Set(nodeIdsOf(split));
      split.edges.forEach(({ source, target }) => {
        expect(ids.has(source)).toBe(true);
        expect(ids.has(target)).toBe(true);
      });
    });

    it('is deterministic', () => {
      expect(splitPinnedAlert(twoAlertGroupTrail(), PIN_ALERT_B)).toEqual(split);
    });

    it('does not mutate its input', () => {
      expect(original).toEqual(twoAlertGroupTrail());
    });

    it('is plain JSON', () => {
      expect(JSON.parse(JSON.stringify(split))).toEqual(split);
    });
  });

  describe('the pinned alert is the first listed', () => {
    it('still puts the pinned piece first and recomputes the rest', () => {
      const split = splitPinnedAlert(twoAlertGroupTrail(), PIN_ALERT_A);
      const ids = nodeIdsOf(split);
      expect(ids.indexOf(PIN_CLASSIFICATION_ID)).toBe(ids.indexOf(PIN) + 1);
      expect(nodeById(split, PIN)).toMatchObject({
        details: { alertCount: 1, confidenceMin: 0.96, confidenceMax: 0.96 },
      });
      expect(nodeById(split, PIN_CLASSIFICATION_ID)).toMatchObject({
        details: { alertCount: 1, confidenceMin: 0.82, confidenceMax: 0.82 },
      });
    });
  });

  describe('the confidence range of the pieces', () => {
    const withAlerts = (
      alerts: TrailAlertRef[],
      confidenceMin: number,
      confidenceMax: number
    ): Trail => ({
      batchExecutionId: 'b',
      nodes: [
        classificationNode(alerts, {
          details: {
            verdict: 'false_positive',
            alertCount: alerts.length,
            alerts,
            confidenceMin,
            confidenceMax,
          },
        }),
      ],
      edges: [],
    });
    const x = alertRef('x', 'false_positive', { confidence: 0.9, isFocus: true });
    const y = alertRef('y', 'false_positive', { confidence: 0.7 });
    const z = alertRef('z', 'false_positive', { confidence: 0.8 });
    const bare = alertRef('bare', 'false_positive');

    it('is recomputed for the rest from the alerts that remain', () => {
      const split = splitPinnedAlert(withAlerts([x, y, z], 0.7, 0.9), 'x');

      expect(nodeById(split, 'class:false_positive')).toMatchObject({
        details: { alertCount: 2, alerts: [y, z], confidenceMin: 0.7, confidenceMax: 0.8 },
      });
      expect(nodeById(split, 'class:false_positive#pin')).toMatchObject({
        details: { alertCount: 1, confidenceMin: 0.9, confidenceMax: 0.9 },
      });
    });

    it('is omitted, not undefined, for a piece whose alerts have no confidence', () => {
      const split = splitPinnedAlert(withAlerts([x, bare], 0.9, 0.9), 'x');
      const rest = nodeById(split, 'class:false_positive');
      const bareSplit = splitPinnedAlert(withAlerts([x, bare], 0.9, 0.9), 'bare');
      const pin = nodeById(bareSplit, 'class:false_positive#pin');

      expect(rest?.type === 'classification' && Object.keys(rest.details)).toEqual([
        'verdict',
        'alertCount',
        'alerts',
      ]);
      expect(pin?.type === 'classification' && Object.keys(pin.details)).toEqual([
        'verdict',
        'alertCount',
        'alerts',
      ]);
    });
  });

  describe('a classification and a decision that span different alerts (Review Focus 1)', () => {
    const original = deepFreeze(mixedDecisionTrail());
    const split = splitPinnedAlert(original, 'x');

    it('splits the classification and the decision that list the pinned alert with others', () => {
      expect(nodeIdsOf(split).filter((id) => !id.startsWith('connector'))).toEqual([
        'batch',
        'class:false_positive#pin',
        'class:false_positive',
        'decision:d1#pin',
        'decision:d1',
        'decision:d2',
        'investigation:inv-1',
        'investigation:inv-2',
      ]);
      expect(nodeById(split, 'decision:d1#pin')).toMatchObject({
        details: {
          alertCount: 1,
          alerts: [alertRef('x', 'false_positive', { confidence: 0.9, isFocus: true })],
          confidenceMin: 0.9,
        },
      });
      expect(nodeById(split, 'decision:d1')).toMatchObject({
        details: { alertCount: 1, confidenceMin: 0.7 },
      });
      expect(nodeById(split, 'class:false_positive')).toMatchObject({
        details: { alertCount: 2, confidenceMin: 0.6, confidenceMax: 0.7 },
      });
      expect(nodeById(split, 'decision:d2')).toBe(nodeById(original, 'decision:d2'));
    });

    it('joins the pieces whose alerts intersect and no other', () => {
      expect(connectorPairs(split, 'evaluated')).toEqual([
        'class:false_positive#pin>decision:d1#pin',
        'class:false_positive>decision:d1',
        'class:false_positive>decision:d2',
      ]);
    });

    it('joins the Investigation of each decision to the pieces of that decision', () => {
      expect(connectorPairs(split, 'recorded_in')).toEqual([
        'decision:d1#pin>investigation:inv-1',
        'decision:d1>investigation:inv-1',
        'decision:d2>investigation:inv-2',
      ]);
    });
  });

  describe('nothing to split', () => {
    it('returns the same trail without a pinned alert', () => {
      const trail = twoAlertGroupTrail();
      expect(splitPinnedAlert(trail, undefined)).toBe(trail);
    });

    it('returns the same trail for an id no node lists', () => {
      const trail = twoAlertGroupTrail();
      expect(splitPinnedAlert(trail, 'nope')).toBe(trail);
    });

    it('returns the same trail for an empty trail', () => {
      const trail: Trail = { batchExecutionId: 'b', nodes: [], edges: [] };
      expect(splitPinnedAlert(trail, 'a1')).toBe(trail);
    });

    it('does not split a group that holds only the pinned alert (Review Focus 2)', () => {
      const trail = creationTrail('a1');
      expect(splitPinnedAlert(trail, 'a1')).toBe(trail);
    });

    it('splits only the groups that hold the pinned alert with others', () => {
      const trail = forkedTrail('a3');
      const split = splitPinnedAlert(trail, 'a3');
      // a3 is alone in its decision and with a1 and a2 in the classification.
      expect(nodeById(split, 'class:false_positive#pin')).toBeDefined();
      expect(nodeById(split, 'decision:fp-below#pin')).toBeUndefined();
      expect(nodeById(split, 'decision:fp-below')).toBe(nodeById(trail, 'decision:fp-below'));
      expect(nodeById(split, 'class:true_positive')).toBe(nodeById(trail, 'class:true_positive'));
      expect(connectorPairs(split, 'evaluated')).toEqual([
        'class:false_positive>decision:fp-candidate',
        'class:false_positive#pin>decision:fp-below',
        'class:true_positive>decision:tp',
      ]);
    });
  });

  describe('a capped list of alerts', () => {
    it('splits by the alerts that are listed and counts the rest from the alertCount', () => {
      const capped = [
        alertRef('a1', 'false_positive', { confidence: 0.5 }),
        alertRef('a2', 'false_positive', { confidence: 0.6 }),
        alertRef('a3', 'false_positive', { confidence: 0.7 }),
      ];
      const trail: Trail = {
        batchExecutionId: 'b',
        nodes: [
          classificationNode(capped, {
            details: { verdict: 'false_positive', alertCount: 7, alerts: capped },
          }),
          decisionNode('d', capped, { alertCount: 7 }),
        ],
        edges: [],
      };

      const split = splitPinnedAlert(trail, 'a2');
      expect(nodeById(split, 'class:false_positive#pin')).toMatchObject({
        details: { alertCount: 1 },
      });
      expect(nodeById(split, 'class:false_positive')).toMatchObject({
        details: {
          alertCount: 6,
          alerts: [capped[0], capped[2]],
          confidenceMin: 0.5,
          confidenceMax: 0.7,
        },
      });
      expect(nodeById(split, 'decision:d')).toMatchObject({
        details: { alertCount: 6, confidenceMin: 0.5 },
      });
    });

    it('keeps a link whose pieces share no listed alert on the rest pieces', () => {
      const listed = [alertRef('a1'), alertRef('a2')];
      const trail: Trail = {
        batchExecutionId: 'b',
        nodes: [
          classificationNode(listed, {
            details: { verdict: 'false_positive', alertCount: 9, alerts: listed },
          }),
          decisionNode('d', [alertRef('a8'), alertRef('a9')], { alertCount: 2 }),
        ],
        edges: [],
      };
      const link = connect('class:false_positive', 'evaluated', 'decision:d');
      const linked: Trail = {
        ...trail,
        nodes: [...trail.nodes, link.node],
        edges: link.edges,
      };

      const split = splitPinnedAlert(linked, 'a1');
      expect(connectorPairs(split, 'evaluated')).toEqual(['class:false_positive>decision:d']);
    });
  });

  describe('links drawn as plain edges', () => {
    it('regenerates them between the pieces as plain edges, in place', () => {
      const alerts = [alertRef('x', 'false_positive'), alertRef('y', 'false_positive')];
      const trail: Trail = {
        batchExecutionId: 'b',
        nodes: [
          batchNode(),
          classificationNode(alerts),
          decisionNode('d', alerts),
          investigationNode('inv-1'),
        ],
        edges: [
          edge('batch', 'classified_as', 'class:false_positive'),
          edge('class:false_positive', 'evaluated', 'decision:d', 'skipped'),
          edge('decision:d', 'recorded_in', 'investigation:inv-1'),
        ],
      };

      const split = splitPinnedAlert(deepFreeze(trail), 'x');

      expect(edgeIdsOf(split)).toEqual([
        'batch--classified_as--class:false_positive#pin',
        'batch--classified_as--class:false_positive',
        'class:false_positive#pin--evaluated--decision:d#pin',
        'class:false_positive--evaluated--decision:d',
        'decision:d#pin--recorded_in--investigation:inv-1',
        'decision:d--recorded_in--investigation:inv-1',
      ]);
      expect(split.edges[2].state).toBe('skipped');
      expect(split.nodes.some(({ type }) => type === 'connector')).toBe(false);
    });
  });

  describe('a node of another shape', () => {
    const malformed = (): Trail => {
      const trail = twoAlertGroupTrail();
      return JSON.parse(
        JSON.stringify({
          ...trail,
          nodes: trail.nodes.map((node) => {
            if (node.id === PIN_CLASSIFICATION_ID) {
              return {
                ...node,
                details: { verdict: 'false_positive', alertCount: 2, alerts: 'nope' },
              };
            }
            return node;
          }),
        })
      );
    };

    it('leaves a group without a readable alert list untouched, joined to every piece of its neighbour, and never throws', () => {
      const trail = deepFreeze(malformed());
      const split = splitPinnedAlert(trail, PIN_ALERT_B);

      expect(nodeById(split, PIN_CLASSIFICATION_ID)).toBe(nodeById(trail, PIN_CLASSIFICATION_ID));
      expect(nodeById(split, PIN)).toBeUndefined();
      expect(nodeById(split, DECISION_PIN)).toBeDefined();
      expect(connectorPairs(split, 'evaluated')).toEqual([
        `${PIN_CLASSIFICATION_ID}>${DECISION_PIN}`,
        `${PIN_CLASSIFICATION_ID}>${PIN_DECISION_ID}`,
      ]);
    });

    it('does not throw for a group without details, a null entry in alerts or a non-string id', () => {
      const trail: Trail = JSON.parse(
        JSON.stringify({
          batchExecutionId: 'b',
          nodes: [
            { id: 'class:one', type: 'classification', status: 'completed', title: 'C' },
            {
              id: 'class:two',
              type: 'classification',
              status: 'completed',
              title: 'C',
              details: { verdict: 'false_positive', alertCount: 2, alerts: [null, { id: 3 }, 'x'] },
            },
          ],
          edges: [],
        })
      );

      expect(() => splitPinnedAlert(trail, 'a1')).not.toThrow();
      expect(splitPinnedAlert(trail, 'a1')).toBe(trail);
      expect(getPinnedPath(trail, 'a1')).toBeUndefined();
      expect(isPinnedPiece(trail.nodes[0], 'a1')).toBe(false);
      expect(isPinnedPiece(trail.nodes[1], 'a1')).toBe(false);
    });
  });
});

describe('getPinnedPath', () => {
  const split = deepFreeze(splitPinnedAlert(twoAlertGroupTrail(), PIN_ALERT_B));
  const path = getPinnedPath(split, PIN_ALERT_B);

  it('is undefined without a pinned alert or when no node holds it', () => {
    expect(getPinnedPath(split, undefined)).toBeUndefined();
    expect(getPinnedPath(split, 'nope')).toBeUndefined();
    expect(getPinnedPath({ batchExecutionId: 'b', nodes: [], edges: [] }, 'a')).toBeUndefined();
  });

  it('holds the pinned pieces, everything upstream of them, everything downstream and the note', () => {
    expect([...(path?.nodeIds ?? [])].sort()).toEqual(
      [
        'rule',
        'alerts',
        'batch',
        'evidence',
        PIN,
        DECISION_PIN,
        INVESTIGATION,
        'creation:creation-exec-1',
        'proposal:prop-1',
        'review:review-exec-1',
        'connector:raised:rule:alerts',
        'connector:triaged_in:alerts:batch',
        `connector:classified_as:batch:${PIN}`,
        `connector:evaluated:${PIN}:${DECISION_PIN}`,
        `connector:recorded_in:${DECISION_PIN}:${INVESTIGATION}`,
        `connector:opened:${INVESTIGATION}:proposal:prop-1`,
        'connector:created:creation:creation-exec-1:proposal:prop-1',
        'connector:reviewed_by:proposal:prop-1:review:review-exec-1',
      ].sort()
    );
  });

  it('leaves out the rest pieces and their connectors', () => {
    expect(path?.nodeIds.has(PIN_CLASSIFICATION_ID)).toBe(false);
    expect(path?.nodeIds.has(PIN_DECISION_ID)).toBe(false);
    expect(path?.nodeIds.has(`connector:classified_as:batch:${PIN_CLASSIFICATION_ID}`)).toBe(false);
    expect(
      path?.nodeIds.has(`connector:evaluated:${PIN_CLASSIFICATION_ID}:${PIN_DECISION_ID}`)
    ).toBe(false);
    expect(path?.nodeIds.has(`connector:recorded_in:${PIN_DECISION_ID}:${INVESTIGATION}`)).toBe(
      false
    );
  });

  it('holds exactly the edges whose two ends are on the path, the note edge included', () => {
    const expected = split.edges
      .filter(({ source, target }) => path?.nodeIds.has(source) && path.nodeIds.has(target))
      .map(({ id }) => id);

    expect([...(path?.edgeIds ?? [])].sort()).toEqual([...expected].sort());
    expect(path?.edgeIds.has('batch--context--evidence')).toBe(true);
    expect(path?.edgeIds.has(`batch--classified_as--connector:classified_as:batch:${PIN}`)).toBe(
      true
    );
    expect(
      path?.edgeIds.has(
        `batch--classified_as--connector:classified_as:batch:${PIN_CLASSIFICATION_ID}`
      )
    ).toBe(false);
    expect(path?.edgeIds.size).toBe(split.edges.length - 6);
  });

  it('does not mutate the trail and holds only ids of the trail', () => {
    const ids = new Set(nodeIdsOf(split));
    path?.nodeIds.forEach((id) => expect(ids.has(id)).toBe(true));
    const edgeIds = new Set(edgeIdsOf(split));
    path?.edgeIds.forEach((id) => expect(edgeIds.has(id)).toBe(true));
  });

  it('is the whole chain of a trail where the pinned alert is alone in its groups', () => {
    const trail = creationTrail('a1');
    const alonePath = getPinnedPath(trail, 'a1');

    expect([...(alonePath?.nodeIds ?? [])].sort()).toEqual(nodeIdsOf(trail).sort());
    expect(alonePath?.edgeIds.size).toBe(trail.edges.length);
  });

  it('does not follow the chain of another group (Review Focus 1)', () => {
    const mixed = splitPinnedAlert(mixedDecisionTrail(), 'x');
    const mixedPath = getPinnedPath(mixed, 'x');

    expect([...(mixedPath?.nodeIds ?? [])].sort()).toEqual(
      [
        'batch',
        'class:false_positive#pin',
        'decision:d1#pin',
        'investigation:inv-1',
        'connector:classified_as:batch:class:false_positive#pin',
        'connector:evaluated:class:false_positive#pin:decision:d1#pin',
        'connector:recorded_in:decision:d1#pin:investigation:inv-1',
      ].sort()
    );
    expect(mixedPath?.nodeIds.has('decision:d2')).toBe(false);
    expect(mixedPath?.nodeIds.has('investigation:inv-2')).toBe(false);
    expect(mixedPath?.nodeIds.has('investigation:inv-2')).toBe(false);
    expect(mixedPath?.nodeIds.has('class:false_positive')).toBe(false);
  });

  it('holds a group that lists the pinned alert with others when the trail was not split', () => {
    const unsplit = mixedDecisionTrail();
    const unsplitPath = getPinnedPath(unsplit, 'z');

    expect(unsplitPath?.nodeIds.has('class:false_positive')).toBe(true);
    expect(unsplitPath?.nodeIds.has('decision:d2')).toBe(true);
  });
});

describe('getPinnedPath follows only the chain of the pinned alert', () => {
  const pathOf = (trail: Trail, alertId: string): ReadonlySet<string> => {
    const path = getPinnedPath(splitPinnedAlert(trail, alertId), alertId);
    if (path === undefined) throw new Error('expected a path');
    return path.nodeIds;
  };

  const withDecisionDetails = (
    trail: Trail,
    decisionId: string,
    update: (details: Record<string, unknown>) => Record<string, unknown>
  ): Trail =>
    JSON.parse(
      JSON.stringify({
        ...trail,
        nodes: trail.nodes.map((node) =>
          node.id === decisionId ? { ...node, details: update({ ...node.details }) } : node
        ),
      })
    );

  const withoutKey =
    (key: string) =>
    (details: Record<string, unknown>): Record<string, unknown> =>
      Object.fromEntries(Object.entries(details).filter(([name]) => name !== key));

  describe('a shared Investigation with the proposals and outcomes of several groups', () => {
    it('leaves out the outcome of a sibling group that hangs off the Investigation', () => {
      const ids = pathOf(forkedTrail('a1'), 'a1');

      ['investigation:inv-1', 'proposal:prop-1', 'review:review-exec-1'].forEach((id) =>
        expect(ids.has(id)).toBe(true)
      );
      expect(ids.has('outcome:fp-below')).toBe(false);
      expect(ids.has('connector:resulted_in:investigation:inv-1:outcome:fp-below')).toBe(false);
      expect(ids.has('decision:fp-below')).toBe(false);
    });

    it('keeps the outcome of a group without a proposal and not the proposal of its sibling', () => {
      const ids = pathOf(forkedTrail('a3'), 'a3');

      expect(ids.has('decision:fp-below')).toBe(true);
      expect(ids.has('investigation:inv-1')).toBe(true);
      expect(ids.has('outcome:fp-below')).toBe(true);
      expect(ids.has('connector:resulted_in:investigation:inv-1:outcome:fp-below')).toBe(true);
      expect(ids.has('proposal:prop-1')).toBe(false);
      expect(ids.has('review:review-exec-1')).toBe(false);
    });

    it('gives each of two decisions on one Investigation only its own proposal, review and outcome', () => {
      const first = pathOf(twoCandidateTrail('a1'), 'a1');
      const second = pathOf(twoCandidateTrail('a2'), 'a2');

      [
        'investigation:inv-1',
        'proposal:prop-1',
        'review:review-1',
        'outcome:cand-1',
        'decision:cand-1',
      ].forEach((id) => expect(first.has(id)).toBe(true));
      ['proposal:prop-2', 'review:review-2', 'outcome:cand-2', 'decision:cand-2'].forEach((id) =>
        expect(first.has(id)).toBe(false)
      );

      [
        'investigation:inv-1',
        'proposal:prop-2',
        'review:review-2',
        'outcome:cand-2',
        'decision:cand-2',
      ].forEach((id) => expect(second.has(id)).toBe(true));
      ['proposal:prop-1', 'review:review-1', 'outcome:cand-1', 'decision:cand-1'].forEach((id) =>
        expect(second.has(id)).toBe(false)
      );
    });

    it('holds the links between kept nodes only', () => {
      const trail = splitPinnedAlert(twoCandidateTrail('a1'), 'a1');
      const path = getPinnedPath(trail, 'a1');

      expect(
        path?.edgeIds.has(
          'investigation:inv-1--opened--connector:opened:investigation:inv-1:proposal:prop-1'
        )
      ).toBe(true);
      expect(
        path?.edgeIds.has(
          'investigation:inv-1--opened--connector:opened:investigation:inv-1:proposal:prop-2'
        )
      ).toBe(false);
      path?.edgeIds.forEach((edgeId) => {
        const found = trail.edges.find(({ id }) => id === edgeId);
        expect(path.nodeIds.has(found?.source ?? '')).toBe(true);
        expect(path.nodeIds.has(found?.target ?? '')).toBe(true);
      });
    });
  });

  describe('the proposal of the decision', () => {
    it('matches the decision proposalId to the rootProposalId, not to the latest revision id', () => {
      const trail: Trail = JSON.parse(
        JSON.stringify({
          ...twoCandidateTrail('a1'),
          nodes: twoCandidateTrail('a1').nodes.map((node) => {
            if (node.id === 'proposal:prop-1') {
              return {
                ...node,
                details: {
                  proposalId: 'prop-1-r2',
                  rootProposalId: 'prop-1',
                  revision: 2,
                  openedByEarlierBatch: true,
                },
              };
            }
            // A sibling whose latest revision id equals the pinned decision's proposal id.
            if (node.id === 'proposal:prop-2') {
              return { ...node, details: { proposalId: 'prop-1', rootProposalId: 'prop-2' } };
            }
            return node;
          }),
        })
      );
      const ids = pathOf(
        withDecisionDetails(trail, 'decision:cand-1', (details) => ({ ...details, mode: 'join' })),
        'a1'
      );

      expect(ids.has('proposal:prop-1')).toBe(true);
      expect(ids.has('review:review-1')).toBe(true);
      expect(ids.has('proposal:prop-2')).toBe(false);
      expect(ids.has('review:review-2')).toBe(false);
    });

    it('keeps no proposal, review or creator run when the decision names none', () => {
      const trail = withDecisionDetails(
        forkedTrail('a1'),
        'decision:fp-candidate',
        withoutKey('proposalId')
      );
      const ids = pathOf(trail, 'a1');

      expect(ids.has('investigation:inv-1')).toBe(true);
      expect(ids.has('proposal:prop-1')).toBe(false);
      expect(ids.has('review:review-exec-1')).toBe(false);
    });

    it('matches a proposal only for a candidate decision: a below-floor group with a stale tag does not get the proposal of its sibling', () => {
      // `az:proposal:prop-1` is still on the alerts of the below-floor group, which shares the Investigation
      // with the candidate group that owns `prop-1`.
      const trail = withDecisionDetails(forkedTrail('a3'), 'decision:fp-below', (details) => ({
        ...details,
        proposalId: 'prop-1',
      }));
      const ids = pathOf(trail, 'a3');

      expect(ids.has('decision:fp-below')).toBe(true);
      expect(ids.has('investigation:inv-1')).toBe(true);
      expect(ids.has('outcome:fp-below')).toBe(true);
      expect(ids.has('proposal:prop-1')).toBe(false);
      expect(ids.has('review:review-exec-1')).toBe(false);
      expect(ids.has('connector:opened:investigation:inv-1:proposal:prop-1')).toBe(false);
    });

    it('matches a proposal for no decision that is not a candidate, whatever its outcome', () => {
      ['below_floor', 'not_a_false_positive'].forEach((outcome) => {
        const trail = withDecisionDetails(forkedTrail('a3'), 'decision:fp-below', (details) => ({
          ...details,
          outcome,
          proposalId: 'prop-1',
        }));
        const ids = pathOf(trail, 'a3');

        expect(ids.has('proposal:prop-1')).toBe(false);
      });
    });

    it('keeps a proposal that is pending creation or unavailable on the path of its own decision only', () => {
      const base = twoCandidateTrail('a1');
      const trail: Trail = JSON.parse(
        JSON.stringify({
          ...base,
          nodes: base.nodes.map((node) => {
            if (node.id === 'proposal:prop-1') {
              return {
                ...node,
                status: 'pending_creation',
                details: { proposalId: 'prop-1', rootProposalId: 'prop-1' },
              };
            }
            if (node.id === 'proposal:prop-2') {
              return {
                ...node,
                status: 'unavailable',
                unavailableReason: 'proposals_unreadable',
                details: { proposalId: 'prop-2', rootProposalId: 'prop-2' },
              };
            }
            return node;
          }),
        })
      );
      const first = pathOf(trail, 'a1');
      const second = pathOf(trail, 'a2');

      expect(first.has('proposal:prop-1')).toBe(true);
      expect(first.has('proposal:prop-2')).toBe(false);
      expect(second.has('proposal:prop-2')).toBe(true);
      expect(second.has('proposal:prop-1')).toBe(false);
    });

    it('keeps the creator run of a kept proposal and not the one of a proposal that is not kept', () => {
      const base = twoCandidateTrail('a1');
      const first = connect('creation:c1', 'created', 'proposal:prop-1');
      const second = connect('creation:c2', 'created', 'proposal:prop-2');
      const trail: Trail = {
        ...base,
        nodes: [...base.nodes, creationNode('c1'), creationNode('c2'), first.node, second.node],
        edges: [...base.edges, ...first.edges, ...second.edges],
      };
      const ids = pathOf(trail, 'a1');

      expect(ids.has('creation:c1')).toBe(true);
      expect(ids.has(first.node.id)).toBe(true);
      expect(ids.has('creation:c2')).toBe(false);
      expect(ids.has(second.node.id)).toBe(false);
    });
  });

  describe('the placeholder of a decision that has no proposal', () => {
    // The server draws `proposal:none:<groupId>` for it (build_trail.ts, `unavailableProposal`).
    const placeholder = (groupId: string): TrailNode => ({
      id: `proposal:none:${groupId}`,
      type: 'proposal',
      status: 'unavailable',
      title: 'Proposal',
      unavailableReason: 'no_proposal_recorded',
      details: { proposalId: '', rootProposalId: '' },
    });

    const noProposalTrail = (firstKey = 'cand-1', secondKey = 'cand-2'): Trail => {
      const [a1, a2] = [alertRef('a1'), alertRef('a2')];
      const links = [
        connect('batch', 'classified_as', 'class:false_positive'),
        connect('class:false_positive', 'evaluated', `decision:${firstKey}`),
        connect('class:false_positive', 'evaluated', `decision:${secondKey}`),
        connect(`decision:${firstKey}`, 'recorded_in', 'investigation:inv-1'),
        connect(`decision:${secondKey}`, 'recorded_in', 'investigation:inv-1'),
        connect('investigation:inv-1', 'opened', `proposal:none:${firstKey}`),
        connect('investigation:inv-1', 'opened', `proposal:none:${secondKey}`),
      ];
      return {
        batchExecutionId: 'b',
        nodes: [
          batchNode(),
          classificationNode([a1, a2]),
          decisionNode(firstKey, [a1]),
          decisionNode(secondKey, [a2]),
          investigationNode('inv-1'),
          placeholder(firstKey),
          placeholder(secondKey),
          ...links.map(({ node }) => node),
        ],
        edges: links.flatMap(({ edges }) => edges),
      };
    };

    it('keeps the placeholder of the decision and its link, and not the one of a sibling decision', () => {
      const first = pathOf(noProposalTrail(), 'a1');
      const second = pathOf(noProposalTrail(), 'a2');

      expect(first.has('proposal:none:cand-1')).toBe(true);
      expect(first.has('connector:opened:investigation:inv-1:proposal:none:cand-1')).toBe(true);
      expect(first.has('proposal:none:cand-2')).toBe(false);
      expect(first.has('connector:opened:investigation:inv-1:proposal:none:cand-2')).toBe(false);
      expect(second.has('proposal:none:cand-2')).toBe(true);
      expect(second.has('proposal:none:cand-1')).toBe(false);
    });

    it('keeps no proposal placeholder for a decision that is not a candidate', () => {
      const trail = withDecisionDetails(noProposalTrail(), 'decision:cand-1', (details) => ({
        ...withoutKey('proposalId')(details),
        outcome: 'below_floor',
      }));
      const ids = pathOf(trail, 'a1');

      expect(ids.has('proposal:none:cand-1')).toBe(false);
      expect(ids.has('proposal:none:cand-2')).toBe(false);
    });

    it('keeps no placeholder for a decision that has neither a proposalId nor a groupId', () => {
      const trail = withDecisionDetails(
        withDecisionDetails(noProposalTrail(), 'decision:cand-1', withoutKey('groupId')),
        'decision:cand-1',
        withoutKey('proposalId')
      );
      const ids = pathOf(trail, 'a1');

      expect(ids.has('investigation:inv-1')).toBe(true);
      expect(ids.has('proposal:none:cand-1')).toBe(false);
      expect(ids.has('proposal:none:cand-2')).toBe(false);
    });

    it('matches the placeholder by its exact id, not by a prefix', () => {
      const ids = pathOf(noProposalTrail('cand-1', 'cand-10'), 'a1');

      expect(ids.has('proposal:none:cand-1')).toBe(true);
      expect(ids.has('proposal:none:cand-10')).toBe(false);
    });

    it('is not kept for a decision that names a proposal', () => {
      const trail = withDecisionDetails(noProposalTrail(), 'decision:cand-1', (details) => ({
        ...details,
        proposalId: 'prop-x',
      }));

      expect(pathOf(trail, 'a1').has('proposal:none:cand-1')).toBe(false);
    });
  });

  describe('a decision that only the pinned classification leads to', () => {
    it('is kept with its Investigation when the classification lists the pinned alert and the decision other alerts', () => {
      // A capped decision list can omit the pinned alert that its classification lists.
      const pinned = alertRef('a1');
      const link = connect('class:false_positive', 'evaluated', 'decision:d');
      const recorded = connect('decision:d', 'recorded_in', 'investigation:inv-1');
      const trail: Trail = {
        batchExecutionId: 'b',
        nodes: [
          classificationNode([pinned], {
            details: { verdict: 'false_positive', alertCount: 5, alerts: [pinned] },
          }),
          decisionNode('d', [alertRef('a2')], { alertCount: 4 }),
          investigationNode('inv-1'),
          link.node,
          recorded.node,
        ],
        edges: [...link.edges, ...recorded.edges],
      };

      const ids = pathOf(trail, 'a1');
      expect(ids.has('decision:d')).toBe(true);
      expect(ids.has('investigation:inv-1')).toBe(true);
    });
  });

  describe('the outcome of the decision', () => {
    it('keeps an outcome that hangs off a kept proposal, as the server draws a proposal without a review', () => {
      const base = twoCandidateTrail('a1');
      const trail: Trail = {
        ...base,
        nodes: base.nodes.filter(
          ({ id }) =>
            id !== 'review:review-1' &&
            !id.startsWith('connector:reviewed_by:proposal:prop-1') &&
            id !== 'connector:resulted_in:review:review-1:outcome:cand-1'
        ),
        edges: base.edges.filter(
          ({ source, target }) =>
            ![source, target].some(
              (id) =>
                id === 'review:review-1' ||
                id === 'connector:reviewed_by:proposal:prop-1:review:review-1' ||
                id === 'connector:resulted_in:review:review-1:outcome:cand-1'
            )
        ),
      };
      const direct = connect('proposal:prop-1', 'resulted_in', 'outcome:cand-1');
      const ids = pathOf(
        {
          ...trail,
          nodes: [...trail.nodes, direct.node],
          edges: [...trail.edges, ...direct.edges],
        },
        'a1'
      );

      expect(ids.has('outcome:cand-1')).toBe(true);
      expect(ids.has(direct.node.id)).toBe(true);
      expect(ids.has('outcome:cand-2')).toBe(false);
    });

    it('without a groupId follows the outcome links of the kept nodes only', () => {
      const ids = pathOf(
        withDecisionDetails(twoCandidateTrail('a1'), 'decision:cand-1', withoutKey('groupId')),
        'a1'
      );

      expect(ids.has('outcome:cand-1')).toBe(true);
      // Reached through a review that is not kept.
      expect(ids.has('outcome:cand-2')).toBe(false);
    });

    it('without a groupId also keeps an outcome that hangs off the shared Investigation', () => {
      const ids = pathOf(
        withDecisionDetails(forkedTrail('a1'), 'decision:fp-candidate', withoutKey('groupId')),
        'a1'
      );

      expect(ids.has('outcome:fp-below')).toBe(true);
    });
  });
});

describe('keepOnlyPath', () => {
  const split = deepFreeze(splitPinnedAlert(twoAlertGroupTrail(), PIN_ALERT_B));
  const path = getPinnedPath(split, PIN_ALERT_B);

  it('keeps the nodes and edges of the path in their order and drops the rest', () => {
    if (path === undefined) throw new Error('expected a path');
    const only = keepOnlyPath(split, path);

    expect(nodeIdsOf(only)).toEqual(nodeIdsOf(split).filter((id) => path.nodeIds.has(id)));
    expect(edgeIdsOf(only)).toEqual(edgeIdsOf(split).filter((id) => path.edgeIds.has(id)));
    expect(nodeIdsOf(only)).not.toContain(PIN_CLASSIFICATION_ID);
    expect(nodeIdsOf(only)).not.toContain(PIN_DECISION_ID);
    expect(nodeIdsOf(only)).toContain('evidence');
    expect(edgeIdsOf(only)).toContain('batch--context--evidence');
    expect(only.batchExecutionId).toBe(split.batchExecutionId);
    expect(only.focusAlertId).toBe(split.focusAlertId);
    expect(JSON.parse(JSON.stringify(only))).toEqual(only);
  });

  it('keeps no edge to a node that was dropped', () => {
    if (path === undefined) throw new Error('expected a path');
    const only = keepOnlyPath(split, path);
    const ids = new Set(nodeIdsOf(only));

    only.edges.forEach(({ source, target }) => {
      expect(ids.has(source)).toBe(true);
      expect(ids.has(target)).toBe(true);
    });
  });
});

describe('isPinnedPiece', () => {
  const split = splitPinnedAlert(twoAlertGroupTrail(), PIN_ALERT_B);
  const get = (trail: Trail, id: string): TrailNode => {
    const node = nodeById(trail, id);
    if (node === undefined) throw new Error(`no node ${id}`);
    return node;
  };

  it('is true for a group node that holds only the pinned alert', () => {
    expect(isPinnedPiece(get(split, PIN), PIN_ALERT_B)).toBe(true);
    expect(isPinnedPiece(get(split, DECISION_PIN), PIN_ALERT_B)).toBe(true);
    expect(isPinnedPiece(get(creationTrail('a1'), 'class:false_positive'), 'a1')).toBe(true);
    expect(isPinnedPiece(get(split, PIN_CLASSIFICATION_ID), PIN_ALERT_A)).toBe(true);
  });

  it('is false for another alert, for a group of several and for a node that is not a group', () => {
    expect(isPinnedPiece(get(split, PIN), PIN_ALERT_A)).toBe(false);
    expect(isPinnedPiece(get(split, PIN_CLASSIFICATION_ID), PIN_ALERT_B)).toBe(false);
    expect(isPinnedPiece(get(twoAlertGroupTrail(), PIN_DECISION_ID), PIN_ALERT_B)).toBe(false);
    expect(isPinnedPiece(get(split, 'batch'), PIN_ALERT_B)).toBe(false);
    expect(isPinnedPiece(get(split, INVESTIGATION), PIN_ALERT_B)).toBe(false);
  });

  it('is false without a pinned alert', () => {
    expect(isPinnedPiece(get(split, PIN), undefined)).toBe(false);
  });
});
