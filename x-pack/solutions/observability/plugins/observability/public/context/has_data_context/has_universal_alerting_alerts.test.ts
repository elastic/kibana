/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expressionsPluginMock } from '@kbn/expressions-plugin/public/mocks';
import { executeEsqlQuery } from '@kbn/alerting-v2-episodes-ui/utils/execute_esql_query';
import {
  buildUniversalAlertsPresenceQuery,
  hasUniversalAlertingAlerts,
} from './has_universal_alerting_alerts';

jest.mock('@kbn/alerting-v2-episodes-ui/utils/execute_esql_query', () => ({
  executeEsqlQuery: jest.fn(),
}));

const executeEsqlQueryMock = jest.mocked(executeEsqlQuery);

describe('buildUniversalAlertsPresenceQuery', () => {
  it('limits the query to one alert event of the space', () => {
    expect(buildUniversalAlertsPresenceQuery('my-space')).toBe(
      'FROM .rule-events | WHERE space_id == "my-space" AND type == "alert" | LIMIT 1 | KEEP space_id'
    );
  });
});

describe('hasUniversalAlertingAlerts', () => {
  const expressions = expressionsPluginMock.createStartContract();

  beforeEach(() => {
    executeEsqlQueryMock.mockReset();
  });

  it('runs the presence query for the space', async () => {
    executeEsqlQueryMock.mockResolvedValue([]);

    await hasUniversalAlertingAlerts({ expressions, spaceId: 'my-space' });

    expect(executeEsqlQueryMock).toHaveBeenCalledWith({
      expressions,
      query: buildUniversalAlertsPresenceQuery('my-space'),
      input: { type: 'kibana_context', esqlVariables: [] },
    });
  });

  it('returns true when an alert event is found', async () => {
    executeEsqlQueryMock.mockResolvedValue([{ space_id: 'my-space' }]);

    await expect(hasUniversalAlertingAlerts({ expressions, spaceId: 'my-space' })).resolves.toBe(
      true
    );
  });

  it('returns false when no alert event is found', async () => {
    executeEsqlQueryMock.mockResolvedValue([]);

    await expect(hasUniversalAlertingAlerts({ expressions, spaceId: 'my-space' })).resolves.toBe(
      false
    );
  });
});
