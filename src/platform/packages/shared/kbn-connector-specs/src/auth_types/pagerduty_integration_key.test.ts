/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import type { AuthContext } from '../connector_spec';
import { PagerdutyIntegrationKeyAuth } from './pagerduty_integration_key';

describe('PagerdutyIntegrationKeyAuth', () => {
  it('requires an integration key and marks it as sensitive', () => {
    expect(PagerdutyIntegrationKeyAuth.schema.safeParse({ routingKey: ' ' }).success).toBe(false);
    expect(PagerdutyIntegrationKeyAuth.schema.shape.routingKey.meta()).toMatchObject({
      sensitive: true,
    });
  });

  it('sends the integration key in the X-Routing-Key header only', async () => {
    const configured = await PagerdutyIntegrationKeyAuth.configure(
      {} as AuthContext,
      axios.create(),
      { routingKey: 'test-key' }
    );

    expect(configured.defaults.headers.common['X-Routing-Key']).toBe('test-key');
    expect(configured.defaults.headers.common.Authorization).toBeUndefined();
  });
});
