/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import { getAlertsIndex, SET_UNMAPPED_NULLIFY } from '../../home/entities_grid/queries/esql';

/** How far back a detection counts on the page. */
export const DETECTIONS_WINDOW_DAYS = 7;

/**
 * Open alerts stamped to an agent, counted per agent, rule and severity. One read feeds both the
 * Detections strip and the badge on each row.
 */
export const buildDetectionsQuery = (namespace: string, from: string): string =>
  [
    SET_UNMAPPED_NULLIFY,
    `FROM ${getAlertsIndex(namespace)}`,
    `| WHERE @timestamp >= ${escapeStringValue(from)} AND kibana.alert.workflow_status != "closed"`,
    '| MV_EXPAND kibana.alert.entity.id',
    '| WHERE STARTS_WITH(kibana.alert.entity.id, "ai_agent:") AND kibana.alert.rule.name IS NOT NULL',
    '| STATS alerts = COUNT(*) BY agent_id = kibana.alert.entity.id, rule = kibana.alert.rule.name,',
    '    severity = kibana.alert.severity',
    '| LIMIT 2000',
  ].join('\n');
