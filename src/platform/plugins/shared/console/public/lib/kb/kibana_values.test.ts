/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { HttpSetup } from '@kbn/core/public';
import { KIBANA_DYNAMIC_VALUE_TYPES } from '../../../common/constants';
import { KibanaValuesProvider } from './kibana_values';

describe('KibanaValuesProvider', () => {
  it('loads spaces, data views, connectors, and paginated rules', async () => {
    const get = jest.fn((path: string, options?: { query?: { page?: number } }) => {
      if (path === '/api/spaces/space') {
        return Promise.resolve([{ id: 'default' }, { id: 'marketing' }]);
      }
      if (path === '/api/data_views') {
        return Promise.resolve({ data_view: [{ id: 'dv-1' }] });
      }
      if (path === '/api/actions/connectors') {
        return Promise.resolve([{ id: 'conn-1' }]);
      }
      if (path === '/api/alerting/rules/_find') {
        const page = options?.query?.page ?? 1;
        if (page === 1) {
          return Promise.resolve({
            data: Array.from({ length: 100 }, (_, index) => ({ id: `rule-${index}` })),
            total: 101,
          });
        }
        return Promise.resolve({ data: [{ id: 'rule-100' }], total: 101 });
      }
      return Promise.reject(new Error(`Unexpected path: ${path}`));
    });

    const provider = new KibanaValuesProvider();
    provider.setHttp({ get } as unknown as HttpSetup);
    await provider.ensureLoaded();

    expect(provider.getValues(KIBANA_DYNAMIC_VALUE_TYPES.SPACE_ID)).toEqual([
      'default',
      'marketing',
    ]);
    expect(provider.getValues(KIBANA_DYNAMIC_VALUE_TYPES.DATA_VIEW_ID)).toEqual(['dv-1']);
    expect(provider.getValues(KIBANA_DYNAMIC_VALUE_TYPES.CONNECTOR_ID)).toEqual(['conn-1']);
    expect(provider.getValues(KIBANA_DYNAMIC_VALUE_TYPES.RULE_ID)).toHaveLength(101);
  });

  it('keeps working when one resource endpoint fails and throttles repeated refreshes', async () => {
    const get = jest.fn((path: string) => {
      if (path === '/api/spaces/space') {
        return Promise.resolve([{ id: 'default' }]);
      }
      return Promise.reject(new Error('Forbidden'));
    });

    const provider = new KibanaValuesProvider();
    provider.setHttp({ get } as unknown as HttpSetup);

    await provider.ensureLoaded();
    const callsAfterFirstLoad = get.mock.calls.length;
    await provider.ensureLoaded();

    expect(provider.getValues(KIBANA_DYNAMIC_VALUE_TYPES.SPACE_ID)).toEqual(['default']);
    expect(provider.getValues(KIBANA_DYNAMIC_VALUE_TYPES.CONNECTOR_ID)).toEqual([]);
    expect(get.mock.calls.length).toBe(callsAfterFirstLoad);
  });
});
