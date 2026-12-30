/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServiceMock } from '@kbn/core/public/mocks';
import { OBSERVABILITY_RULE_TYPE_IDS_WITH_SUPPORTED_STACK_RULE_TYPES } from '@kbn/observability-shared-plugin/common';
import { hasClassicObservabilityAlerts } from './has_classic_observability_alerts';

describe('hasClassicObservabilityAlerts', () => {
  it('requests a single observability alert without source or total hits', async () => {
    const http = httpServiceMock.createStartContract();
    http.post.mockResolvedValue({ hits: { hits: [] } });

    await hasClassicObservabilityAlerts({ http });

    expect(http.post).toHaveBeenCalledWith('/internal/rac/alerts/find', {
      body: JSON.stringify({
        rule_type_ids: OBSERVABILITY_RULE_TYPE_IDS_WITH_SUPPORTED_STACK_RULE_TYPES,
        query: { match_all: {} },
        size: 1,
        track_total_hits: false,
        _source: false,
      }),
      signal: undefined,
    });
  });

  it('returns true when an alert is found', async () => {
    const http = httpServiceMock.createStartContract();
    http.post.mockResolvedValue({ hits: { hits: [{ _id: 'alert-1' }] } });

    await expect(hasClassicObservabilityAlerts({ http })).resolves.toBe(true);
  });

  it('returns false when no alert is found', async () => {
    const http = httpServiceMock.createStartContract();
    http.post.mockResolvedValue({ hits: { hits: [] } });

    await expect(hasClassicObservabilityAlerts({ http })).resolves.toBe(false);
  });

  it('rejects when the request fails', async () => {
    const http = httpServiceMock.createStartContract();
    http.post.mockRejectedValue(new Error('Boom'));

    await expect(hasClassicObservabilityAlerts({ http })).rejects.toThrow('Boom');
  });
});
