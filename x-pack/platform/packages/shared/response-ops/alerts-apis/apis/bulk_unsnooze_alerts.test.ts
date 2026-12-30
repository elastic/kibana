/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { bulkUnsnoozeAlerts } from './bulk_unsnooze_alerts';

const http = httpServiceMock.createStartContract();

describe('bulkUnsnoozeAlerts', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('calls bulk unsnooze API with grouped rules payload', async () => {
    const rules = [
      { rule_id: 'rule-1', alert_instance_ids: ['alert-1', 'alert-2'] },
      { rule_id: 'rule-2', alert_instance_ids: ['alert-3'] },
    ];

    await bulkUnsnoozeAlerts({ http, rules });

    expect(http.post).toHaveBeenCalledWith('/internal/alerting/alerts/_bulk_unsnooze', {
      body: JSON.stringify({ rules }),
    });
  });
});
