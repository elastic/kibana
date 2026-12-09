/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StrategyHealth } from '../../../common/health';
import type { ManagedRule } from '../../lib/rules/managed_rule_reader';
import { MANAGED_RULE_TAG, getStrategyTag } from '../../lib/rules/rule_identity';
import type { DetectionStrategyDescriptor } from '../../lib/strategies/types';
import { toStrategiesResponse } from './to_strategies_response';

const createDescriptor = (id: string): DetectionStrategyDescriptor => ({
  id,
  version: 1,
  name: `Strategy ${id}`,
  description: `What ${id} watches`,
  cadence_minutes: 5,
  settle_minutes: 1,
  daily_new_event_cap: 10,
});

const createHealth = (id: string): StrategyHealth => ({
  id,
  name: `Strategy ${id}`,
  last_run_at: null,
  lag_minutes: null,
  consecutive_failures: 0,
  last_error: null,
  signals_last_hour: 0,
  last_run_notes: [],
});

const createRule = ({ id, tags }: { id: string; tags: string[] }): ManagedRule => ({
  id,
  name: `Rule ${id}`,
  enabled: true,
  every: '5m',
  created_at: '2026-11-26T10:00:00.000Z',
  tags: [MANAGED_RULE_TAG, ...tags],
});

const DESCRIPTORS = [createDescriptor('known_failures'), createDescriptor('error_rate')];
const HEALTH = DESCRIPTORS.map(({ id }) => createHealth(id));

describe('toStrategiesResponse', () => {
  it('lists each strategy with the rules it owns, and none for a strategy that owns none', () => {
    const response = toStrategiesResponse({
      descriptors: DESCRIPTORS,
      health: HEALTH,
      rules: [
        createRule({
          id: 'r1',
          tags: [getStrategyTag('known_failures'), 'nightshift:detection_engine:source:logs-shop'],
        }),
        // Owned by no strategy: not listed under any.
        createRule({ id: 'r2', tags: [] }),
      ],
    });

    expect(response).toEqual({
      strategies: [
        expect.objectContaining({
          id: 'known_failures',
          cadence_minutes: 5,
          rules: [{ id: 'r1', name: 'Rule r1', enabled: true, source_id: 'logs-shop' }],
          health: HEALTH[0],
        }),
        expect.objectContaining({ id: 'error_rate', rules: [] }),
      ],
    });
  });

  it.each(['not_set_up', 'unavailable'] as const)(
    'still lists every strategy without the rules (%s), with rules null and the reason',
    (reason) => {
      const response = toStrategiesResponse({
        descriptors: DESCRIPTORS,
        health: HEALTH,
        rules: reason,
      });

      expect(response).toMatchObject({
        rules_unavailable_reason: reason,
        strategies: [
          { id: 'known_failures', rules: null },
          { id: 'error_rate', rules: null },
        ],
      });
    }
  );
});
