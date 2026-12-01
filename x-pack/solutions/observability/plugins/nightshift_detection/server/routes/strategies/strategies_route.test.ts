/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { StrategyHealth } from '../../../common/health';
import type { AccountScope } from '../../lib/engine/account_scope';
import type { EngineHealthService } from '../../lib/health/engine_health_service';
import type { DetectionAccountService } from '../../lib/service_account/detection_account';
import { StrategyCatalog } from '../../lib/strategies/strategy_catalog';
import { createTestStrategy, TEST_STRATEGY_ID } from '../../test_utils/test_strategy';
import type { EngineRouteContext } from '../engine_route_context';
import { StrategiesRoute } from './strategies_route';

const HEALTH: StrategyHealth = {
  id: TEST_STRATEGY_ID,
  name: 'Test strategy',
  last_run_at: null,
  lag_minutes: null,
  consecutive_failures: 0,
  last_error: null,
  signals_last_hour: 0,
  last_run_notes: [],
};

describe('StrategiesRoute', () => {
  // Credentials that can't be minted, an Alerting refusal or too many rules all fail the read.
  it('answers with the strategies and their health when the rules cannot be read', async () => {
    const response = httpServerMock.createResponseFactory();
    const logger = loggingSystemMock.createLogger();
    const route = new StrategiesRoute(
      {
        response,
        availability: { isAvailable: async () => true },
        getSpaceId: () => 'default',
      } as unknown as EngineRouteContext,
      httpServerMock.createKibanaRequest(),
      new StrategyCatalog([createTestStrategy()]),
      { getHealth: async () => ({ strategies: [HEALTH] }) } as unknown as EngineHealthService,
      {
        getDetectionEngineAccountId: async () => 'nightshift_detection',
        asDetectionEngineAccount: async () => {
          throw new Error('Alerting refused the read');
        },
      } as unknown as DetectionAccountService,
      {} as AccountScope,
      logger
    );

    await route.handle();

    expect(response.ok).toHaveBeenCalledWith({
      body: {
        rules_unavailable_reason: 'unavailable',
        strategies: [
          expect.objectContaining({ id: TEST_STRATEGY_ID, rules: null, health: HEALTH }),
        ],
      },
    });
    expect(logger.warn).toHaveBeenCalledWith(
      'Could not read the detection rules of space [default]: Alerting refused the read'
    );
  });
});
