/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getDisplayedAiSummary } from '../ai_summary/get_displayed_ai_summary';
import {
  NODE_WIDTH,
  ENTITY_NODE_WITH_RISK_SCORE_CHANGE_WIDTH,
  ENTITY_NODE_TOTAL_HEIGHT,
  ENTITY_NODE_WITH_AI_SUMMARY_TOTAL_HEIGHT,
  ENTITY_NODE_RISK_SCORE_SECTION_HEIGHT,
  ENTITY_NODE_BADGES_ROW_HEIGHT,
} from '../styles';
import { getDisplayedEntityBadges } from './get_displayed_entity_badges';
import { getDisplayedEntityRisk, type DisplayedEntityRiskNode } from './get_displayed_entity_risk';

/** Returns the card width of an entity node, widened when its risk score section shows a change. */
export const getEntityNodeWidth = (node: DisplayedEntityRiskNode): number =>
  getDisplayedEntityRisk(node)?.change != null
    ? ENTITY_NODE_WITH_RISK_SCORE_CHANGE_WIDTH
    : NODE_WIDTH;

/**
 * Returns the height the layout reserves for an entity node: taller when the card renders the AI
 * summary panel, the risk score section, the header badge row, or any combination of them.
 */
export const getEntityNodeHeight = (node: DisplayedEntityRiskNode): number => {
  const height = getDisplayedAiSummary(node)
    ? ENTITY_NODE_WITH_AI_SUMMARY_TOTAL_HEIGHT
    : ENTITY_NODE_TOTAL_HEIGHT;
  return (
    height +
    (getDisplayedEntityRisk(node) ? ENTITY_NODE_RISK_SCORE_SECTION_HEIGHT : 0) +
    (getDisplayedEntityBadges(node) ? ENTITY_NODE_BADGES_ROW_HEIGHT : 0)
  );
};
