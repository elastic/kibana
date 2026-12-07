/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ACTION_POLICY_KI_TYPE, RULE_KI_TYPE } from '@kbn/agent-builder-elastic-ai-index-ki-types';
import { formatKiTypeLabel } from './ki_display';

describe('formatKiTypeLabel', () => {
  it('labels the alerting rule type as universal alerting', () => {
    expect(formatKiTypeLabel(RULE_KI_TYPE)).toBe('universal alerting rule');
  });

  it('labels the alerting action policy type as universal alerting', () => {
    expect(formatKiTypeLabel(ACTION_POLICY_KI_TYPE)).toBe('universal alerting action policy');
  });

  it('replaces dots and underscores for other types', () => {
    expect(formatKiTypeLabel('significant_event')).toBe('significant event');
  });
});
