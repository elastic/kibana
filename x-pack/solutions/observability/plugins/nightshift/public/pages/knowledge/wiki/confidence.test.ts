/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { confidenceOf } from './confidence';
import { UNOWNED_CLUSTER, type KnowledgeNode } from './knowledge_graph';

const node = (overrides: Partial<KnowledgeNode>): KnowledgeNode => ({
  id: 'x',
  kind: 'runbook',
  label: 'X',
  certainty: 'unconfirmed',
  cluster: 'team:sre',
  investigations: 0,
  ...overrides,
});

describe('confidenceOf', () => {
  it('rates wiki pages by status and corroborations', () => {
    expect(confidenceOf(node({ certainty: 'confirmed', corroborations: 3 }))).toMatchObject({
      level: 'high',
      reason: 'Established, confirmed by 3 investigations',
    });
    expect(confidenceOf(node({ corroborations: 1 }))).toMatchObject({
      level: 'medium',
      reason: 'Tentative, corroborated by 1 investigation',
    });
    expect(confidenceOf(node({}))).toMatchObject({
      level: 'low',
      reason: 'Tentative, not corroborated yet',
    });
  });

  it('rates memories by their own confidence score', () => {
    expect(
      confidenceOf(
        node({
          kind: 'memory',
          certainty: 'learned',
          memoryConfidence: 0.26,
          memoryUsefulness: 0.67,
        })
      )
    ).toMatchObject({ level: 'low', reason: 'Memory confidence 26%, usefulness 67%' });
    expect(confidenceOf(node({ kind: 'memory', memoryConfidence: 0.45 })).level).toBe('medium');
    expect(confidenceOf(node({ kind: 'memory', memoryConfidence: 0.8 })).level).toBe('high');
  });

  it('rates ownership: confirmed, suggested from a source, or no owner', () => {
    expect(confidenceOf(node({ kind: 'team', certainty: 'confirmed' })).level).toBe('high');
    expect(confidenceOf(node({ kind: 'service', source: 'PagerDuty' }))).toMatchObject({
      level: 'medium',
      reason: 'Discovered from PagerDuty, not confirmed',
    });
    expect(confidenceOf(node({ kind: 'service', cluster: UNOWNED_CLUSTER }))).toMatchObject({
      level: 'low',
      reason: 'Seen in investigations, no owner yet',
    });
  });

  it('rates decision trees by status', () => {
    expect(confidenceOf(node({ kind: 'decision_tree', certainty: 'confirmed' })).level).toBe(
      'high'
    );
    expect(confidenceOf(node({ kind: 'decision_tree' })).level).toBe('medium');
  });
});
