/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  GRID_SIZE,
  NODE_WIDTH,
  ENTITY_NODE_WITH_RISK_SCORE_CHANGE_WIDTH,
  NODE_HEIGHT,
  NODE_LABEL_WIDTH,
  ENTITY_NODE_LABEL_WIDTH,
  NODE_LABEL_HEIGHT,
  ENTITY_NODE_TOTAL_HEIGHT,
  ENTITY_NODE_WITH_AI_SUMMARY_TOTAL_HEIGHT,
  ENTITY_NODE_RISK_SCORE_SECTION_HEIGHT,
} from './constants';

describe('constants', () => {
  it('should set NODE_WIDTH a multiplication of 2*GRID_SIZE', () => {
    expect(NODE_WIDTH % (2 * GRID_SIZE)).toBe(0);
  });

  it('should set ENTITY_NODE_WITH_RISK_SCORE_CHANGE_WIDTH a multiplication of 2*GRID_SIZE', () => {
    expect(ENTITY_NODE_WITH_RISK_SCORE_CHANGE_WIDTH % (2 * GRID_SIZE)).toBe(0);
  });

  it('should set NODE_HEIGHT a multiplication of 2*GRID_SIZE', () => {
    expect(NODE_HEIGHT % (2 * GRID_SIZE)).toBe(0);
  });

  it('should set NODE_LABEL_WIDTH a multiplication of 2*GRID_SIZE', () => {
    expect(NODE_LABEL_WIDTH % (2 * GRID_SIZE)).toBe(0);
  });

  it('should set ENTITY_NODE_LABEL_WIDTH a multiplication of 2*GRID_SIZE', () => {
    expect(ENTITY_NODE_LABEL_WIDTH % (2 * GRID_SIZE)).toBe(0);
  });

  it('should set NODE_LABEL_HEIGHT a multiplication of 2*GRID_SIZE', () => {
    expect(NODE_LABEL_HEIGHT % (2 * GRID_SIZE)).toBe(0);
  });

  it('should set ENTITY_NODE_WITH_AI_SUMMARY_TOTAL_HEIGHT a multiplication of 2*GRID_SIZE', () => {
    expect(ENTITY_NODE_WITH_AI_SUMMARY_TOTAL_HEIGHT % (2 * GRID_SIZE)).toBe(0);
  });

  it('should set ENTITY_NODE_RISK_SCORE_SECTION_HEIGHT a multiplication of 2*GRID_SIZE', () => {
    expect(ENTITY_NODE_RISK_SCORE_SECTION_HEIGHT % (2 * GRID_SIZE)).toBe(0);
  });

  it('should reserve more height for an entity card with the AI summary panel', () => {
    expect(ENTITY_NODE_WITH_AI_SUMMARY_TOTAL_HEIGHT).toBeGreaterThan(ENTITY_NODE_TOTAL_HEIGHT);
  });
});
