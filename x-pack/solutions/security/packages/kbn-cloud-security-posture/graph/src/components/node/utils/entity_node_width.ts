/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityNodeViewModel } from '../../types';
import { showStackedShape } from '../../utils';
import { NODE_WIDTH, ENTITY_NODE_WITH_RISK_SCORE_CHANGE_WIDTH } from '../styles';

/**
 * Returns the card width of an entity node, widened when its risk score section shows a change.
 * The server sends the change only for the origin entity and the actors of the origin events; the
 * non-interactive preview shows no risk score section.
 */
export const getEntityNodeWidth = (node: EntityNodeViewModel): number => {
  const { count, riskScore, documentsData, interactive } = node;
  return interactive &&
    !showStackedShape(count) &&
    riskScore?.max != null &&
    documentsData?.[0]?.entity?.riskScoreChange != null
    ? ENTITY_NODE_WITH_RISK_SCORE_CHANGE_WIDTH
    : NODE_WIDTH;
};
