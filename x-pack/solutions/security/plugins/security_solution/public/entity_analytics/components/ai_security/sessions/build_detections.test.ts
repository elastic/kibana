/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mockInventoryRow as row } from '../components/test_utils';
import { buildDetections, DETECTIONS_STRIP_MAX } from './build_detections';

const account = row({ entityId: 'ai_agent:a@example.org@claude_code', isAccountRow: true });
const other = row({ entityId: 'ai_agent:b@example.org@claude_code' });

describe('buildDetections', () => {
  it('orders the strip by severity then count, and names each agent its most severe detection', () => {
    const { strip, topByRow } = buildDetections(
      [
        {
          agentId: 'ai_agent:a@example.org@claude_code',
          rule: 'Bypass',
          severity: 'medium',
          alerts: 2,
        },
        { agentId: 'ai_agent:a@example.org@claude_code', rule: 'AWS', severity: 'high', alerts: 1 },
        { agentId: 'ai_agent:b@example.org@claude_code', rule: 'AWS', severity: 'high', alerts: 4 },
        {
          agentId: 'ai_agent:unknown@claude_code',
          rule: 'Ignored',
          severity: 'critical',
          alerts: 9,
        },
      ],
      [account, other]
    );
    expect(strip.map(({ rule }) => rule)).toEqual(['AWS', 'Bypass']);
    expect(strip[0]).toMatchObject({ alerts: 5, severity: 'high' });
    expect(strip[0].rowIds).toEqual([
      'ai_agent:a@example.org@claude_code',
      'ai_agent:b@example.org@claude_code',
    ]);
    expect(topByRow.get('ai_agent:a@example.org@claude_code')).toMatchObject({
      rule: 'AWS',
      severity: 'high',
    });
  });

  it('shows at most five rules', () => {
    const counts = Array.from({ length: 8 }, (_, i) => ({
      agentId: other.entityId,
      rule: `Rule ${i}`,
      severity: 'low',
      alerts: i + 1,
    }));
    expect(buildDetections(counts, [other]).strip).toHaveLength(DETECTIONS_STRIP_MAX);
  });
});
