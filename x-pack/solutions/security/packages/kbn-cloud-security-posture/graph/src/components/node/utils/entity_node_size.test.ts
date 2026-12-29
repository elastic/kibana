/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  NODE_WIDTH,
  ENTITY_NODE_WITH_RISK_SCORE_CHANGE_WIDTH,
  ENTITY_NODE_TOTAL_HEIGHT,
  ENTITY_NODE_WITH_AI_SUMMARY_TOTAL_HEIGHT,
  ENTITY_NODE_RISK_SCORE_SECTION_HEIGHT,
  ENTITY_NODE_BADGES_ROW_HEIGHT,
} from '../styles';
import { getEntityNodeHeight, getEntityNodeWidth } from './entity_node_size';

const origin = { interactive: true, isOrigin: true, riskScore: { min: 72, max: 72 } };
const withEntity = (entity: Record<string, unknown>) => [
  { id: 'e1', type: 'entity' as const, entity },
];

describe('getEntityNodeWidth', () => {
  it('widens the card when its risk score section shows a change', () => {
    expect(
      getEntityNodeWidth({ ...origin, documentsData: withEntity({ riskScoreChange: 0 }) })
    ).toBe(ENTITY_NODE_WITH_RISK_SCORE_CHANGE_WIDTH);
  });

  it('keeps the regular width without a change', () => {
    expect(getEntityNodeWidth(origin)).toBe(NODE_WIDTH);
  });

  it('keeps the regular width when the card shows no risk score section', () => {
    expect(
      getEntityNodeWidth({
        ...origin,
        interactive: false,
        documentsData: withEntity({ riskScoreChange: 5 }),
      })
    ).toBe(NODE_WIDTH);
  });
});

describe('getEntityNodeHeight', () => {
  const aiSummary = { text: 'Summary' };

  it('reserves the regular height for a card without the extra sections', () => {
    expect(getEntityNodeHeight({ interactive: true })).toBe(ENTITY_NODE_TOTAL_HEIGHT);
  });

  it('adds the risk score section and the badge row to an origin card', () => {
    expect(getEntityNodeHeight(origin)).toBe(
      ENTITY_NODE_TOTAL_HEIGHT +
        ENTITY_NODE_RISK_SCORE_SECTION_HEIGHT +
        ENTITY_NODE_BADGES_ROW_HEIGHT
    );
  });

  it('reserves the badge row without a risk section', () => {
    expect(
      getEntityNodeHeight({
        interactive: true,
        documentsData: withEntity({ riskLevel: 'High' }),
      })
    ).toBe(ENTITY_NODE_TOTAL_HEIGHT + ENTITY_NODE_BADGES_ROW_HEIGHT);
  });

  it('keeps the regular height for a non-origin card', () => {
    expect(
      getEntityNodeHeight({
        interactive: true,
        riskScore: { min: 72, max: 72 },
        documentsData: withEntity({ availableInEntityStore: true, engine_type: 'host' }),
      })
    ).toBe(ENTITY_NODE_TOTAL_HEIGHT);
  });

  it('uses the AI summary height for a card with the AI summary panel', () => {
    expect(
      getEntityNodeHeight({ interactive: true, documentsData: withEntity({ aiSummary }) })
    ).toBe(ENTITY_NODE_WITH_AI_SUMMARY_TOTAL_HEIGHT);
  });

  it('adds the badge row to the AI summary height of an origin card', () => {
    expect(
      getEntityNodeHeight({
        interactive: true,
        isOrigin: true,
        documentsData: withEntity({ aiSummary }),
      })
    ).toBe(ENTITY_NODE_WITH_AI_SUMMARY_TOTAL_HEIGHT + ENTITY_NODE_BADGES_ROW_HEIGHT);
  });

  it('stacks the AI summary, the risk score section and the badge row', () => {
    expect(getEntityNodeHeight({ ...origin, documentsData: withEntity({ aiSummary }) })).toBe(
      ENTITY_NODE_WITH_AI_SUMMARY_TOTAL_HEIGHT +
        ENTITY_NODE_RISK_SCORE_SECTION_HEIGHT +
        ENTITY_NODE_BADGES_ROW_HEIGHT
    );
  });
});
