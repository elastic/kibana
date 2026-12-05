/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OPTIMIZER_ATTRIBUTES as ATTR } from '../../../common/step_types/poc_learned_knowledge_optimizer';
import { planAdjustments, type DecisionRecord, type LearnedItem } from './plan_adjustments';

const NOW = Date.parse('2026-12-03T12:00:00.000Z');
const FUTURE = '2027-01-02T12:00:00.000Z';
const LATER = '2027-01-10T12:00:00.000Z';
const PAST = '2026-12-01T12:00:00.000Z';

const decision = (overrides: Partial<DecisionRecord> & { id: string }): DecisionRecord => ({
  memory_id: `memory-${overrides.id}`,
  key_hash: `hash-${overrides.id}`,
  expires_at: FUTURE,
  revoked: false,
  approvals: [{ investigation_id: `investigation-${overrides.id}` }],
  ...overrides,
});

const item = (
  id: string,
  memories: string[],
  overrides: Partial<LearnedItem> = {}
): LearnedItem => ({
  id,
  type: 'fact.expected_activity',
  attributes: {},
  references: memories.map((memory) => ({
    uri: `session-memory://${memory}`,
    relation: 'derived_from',
  })),
  expires_at: null,
  ...overrides,
});

const plan = (
  items: LearnedItem[],
  decisions: DecisionRecord[],
  truePositives: Record<string, string[]> = {}
) =>
  planAdjustments({
    items,
    decisions,
    truePositiveAlertsByHash: new Map(Object.entries(truePositives)),
    now: NOW,
  });

describe('planAdjustments', () => {
  it('marks an item learned from one decision tentative, expiring with it, and links its Investigation', () => {
    const { updates } = plan([item('fact-1', ['memory-a'])], [decision({ id: 'a' })]);

    expect(updates).toEqual([
      expect.objectContaining({
        ki_id: 'fact-1',
        expires_at: FUTURE,
        attributes: expect.objectContaining({
          [ATTR.trust]: 'tentative',
          [ATTR.trustDecisions]: ['a'],
          [ATTR.trustApprovals]: ['investigation-a'],
          [ATTR.contested]: false,
        }),
      }),
    ]);
    expect(updates[0].references).toContainEqual(
      expect.objectContaining({ uri: 'conversation://investigation-a', relation: 'relates_to' })
    );
  });

  it('establishes an item when its decision is approved again in another investigation, linking both', () => {
    const { updates } = plan(
      [item('entity-pattern', ['memory-a'], { type: 'entity.approved_pattern' })],
      [
        decision({
          id: 'a',
          approvals: [
            { investigation_id: 'investigation-1' },
            { investigation_id: 'investigation-2' },
          ],
        }),
      ]
    );

    expect(updates[0].attributes[ATTR.trust]).toBe('established');
    expect(updates[0].attributes[ATTR.trustApprovals]).toEqual([
      'investigation-1',
      'investigation-2',
    ]);
    expect(updates[0].references.map(({ uri }) => uri)).toEqual(
      expect.arrayContaining(['conversation://investigation-1', 'conversation://investigation-2'])
    );
  });

  it('counts a repeat approval in the same investigation once', () => {
    const { updates } = plan(
      [item('fact-1', ['memory-a'])],
      [
        decision({
          id: 'a',
          approvals: [
            { investigation_id: 'investigation-1' },
            { investigation_id: 'investigation-1' },
          ],
        }),
      ]
    );

    expect(updates[0].attributes[ATTR.trust]).toBe('tentative');
  });

  it('keeps an item two different decisions rest on tentative, and keeps the later expiry', () => {
    const { updates } = plan(
      [item('entity-program', ['memory-a', 'memory-b'], { type: 'entity.program' })],
      [decision({ id: 'a' }), decision({ id: 'b', expires_at: LATER })]
    );

    expect(updates[0].attributes[ATTR.trust]).toBe('tentative');
    expect(updates[0].attributes[ATTR.trustDecisions]).toEqual(['a', 'b']);
    expect(updates[0].expires_at).toBe(LATER);
  });

  it('marks the items that state a contradicted decision contested, and not the entities it happened on', () => {
    const decisions = [decision({ id: 'a' })];
    const { updates } = plan(
      [
        item('entity-pattern', ['memory-a', 'memory-tp'], {
          type: 'entity.approved_pattern',
          attributes: { decision_id: 'a' },
        }),
        item('fact-1', ['memory-a', 'memory-tp']),
        item('entity-host', ['memory-a', 'memory-tp'], { type: 'entity.host' }),
      ],
      decisions,
      { 'hash-a': ['alert-attack'] }
    );
    const byId = new Map(updates.map((update) => [update.ki_id, update]));

    expect(byId.get('entity-pattern')?.attributes[ATTR.contested]).toBe(true);
    expect(byId.get('entity-pattern')?.attributes[ATTR.contestedByAlerts]).toEqual([
      'alert-attack',
    ]);
    expect(byId.get('fact-1')?.attributes[ATTR.contested]).toBe(true);
    expect(byId.get('entity-host')?.attributes[ATTR.contested]).toBe(false);
  });

  it('keeps the contested marker after a later approval of the same decision while the verdict stands', () => {
    const contested = item('fact-1', ['memory-a'], {
      attributes: { [ATTR.contested]: true },
    });
    const { updates } = plan([contested], [decision({ id: 'a', expires_at: LATER })], {
      'hash-a': ['alert-attack'],
    });

    expect(updates[0].attributes[ATTR.contested]).toBe(true);
    expect(updates[0].expires_at).toBe(LATER);
  });

  it('sets a past expiry when every decision behind an item expired', () => {
    const { updates } = plan(
      [item('fact-1', ['memory-a'])],
      [decision({ id: 'a', expires_at: PAST })]
    );

    expect(updates[0].expires_at).toBe(PAST);
  });

  it('retracts an item learned only from revoked decisions', () => {
    const { deletes, updates } = plan(
      [item('fact-1', ['memory-a'])],
      [decision({ id: 'a', revoked: true })]
    );

    expect(updates).toEqual([]);
    expect(deletes).toEqual([{ ki_id: 'fact-1', reason: 'learned only from revoked decision a' }]);
  });

  it('retracts an item whose approval was revoked even when it also cites counter-evidence', () => {
    const { deletes } = plan(
      [item('fact-1', ['memory-a', 'memory-tp'])],
      [decision({ id: 'a', revoked: true })]
    );

    expect(deletes).toEqual([{ ki_id: 'fact-1', reason: 'learned only from revoked decision a' }]);
  });

  it('flags a person-edited item for review instead of retracting it, as unsupported', () => {
    const { deletes, updates } = plan(
      [item('fact-1', ['memory-a'], { attributes: { 'memory.edited_by': 'api://edit' } })],
      [decision({ id: 'a', revoked: true })]
    );

    expect(deletes).toEqual([]);
    expect(updates[0].attributes[ATTR.needsReview]).toBe(true);
    expect(updates[0].attributes[ATTR.trust]).toBe('unsupported');
  });

  it('counts a decision an item names in its text, such as a fact written from counter-evidence alone', () => {
    const decisionId = 'fp-decision-174f8bbcd641916a';
    const narrowed = item('fact-contested', ['memory-tp'], {
      title: `Expected activity (contested): approved pattern (${decisionId})`,
    });

    expect(
      plan([narrowed], [decision({ id: decisionId, key_hash: 'hash' })], { hash: ['alert-attack'] })
        .updates[0].attributes[ATTR.contested]
    ).toBe(true);
    expect(plan([narrowed], [decision({ id: decisionId, revoked: true })]).deletes).toEqual([
      { ki_id: 'fact-contested', reason: `learned only from revoked decision ${decisionId}` },
    ]);
  });

  it('expires a relationship no later than the earlier of its two ends', () => {
    const { updates } = plan(
      [
        item('entity-pattern', ['memory-a'], { type: 'entity.approved_pattern' }),
        item('entity-program', ['memory-a', 'memory-b'], { type: 'entity.program' }),
        item('relationship-1', [], {
          type: 'memory.relationship',
          attributes: { 'memory.key': 'entity-pattern|involves|entity-program' },
        }),
      ],
      [decision({ id: 'a', expires_at: PAST }), decision({ id: 'b', expires_at: LATER })]
    );

    expect(updates.find(({ ki_id: id }) => id === 'relationship-1')).toEqual(
      expect.objectContaining({ expires_at: PAST, attributes: {} })
    );
  });

  it('leaves items that rest on no decision, relationships and items already up to date alone', () => {
    const settled = item('fact-1', ['memory-a'], {
      expires_at: FUTURE,
      attributes: {
        [ATTR.trust]: 'tentative',
        [ATTR.trustDecisions]: ['a'],
        [ATTR.trustApprovals]: ['investigation-a'],
        [ATTR.contested]: false,
        [ATTR.contestedByAlerts]: [],
        [ATTR.needsReview]: false,
      },
      references: [
        { uri: 'session-memory://memory-a', relation: 'derived_from' },
        { uri: 'conversation://investigation-a', relation: 'relates_to' },
      ],
    });
    const result = plan(
      [
        settled,
        item('fact-other', ['memory-unknown']),
        item('relationship-1', ['memory-a'], { type: 'memory.relationship' }),
      ],
      [decision({ id: 'a' })]
    );

    expect(result.updates).toEqual([]);
    expect(result.deletes).toEqual([]);
    expect(result.unchanged).toBe(1);
  });
});
