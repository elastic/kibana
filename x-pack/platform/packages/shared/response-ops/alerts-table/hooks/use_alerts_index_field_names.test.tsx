/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { FunctionComponent } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { testQueryClientConfig } from '@kbn/alerts-ui-shared/src/common/test_utils/test_query_client_config';
import { AlertsQueryContext } from '@kbn/alerts-ui-shared/src/common/contexts/alerts_query_context';
import { useAlertsIndexFieldNames } from './use_alerts_index_field_names';

const queryClient = new QueryClient(testQueryClientConfig);
const wrapper: FunctionComponent<React.PropsWithChildren<{}>> = ({ children }) => (
  <QueryClientProvider client={queryClient} context={AlertsQueryContext}>
    {children}
  </QueryClientProvider>
);

describe('useAlertsIndexFieldNames', () => {
  const http = httpServiceMock.createStartContract();

  beforeEach(() => {
    queryClient.clear();
    http.get.mockClear();
    http.get.mockResolvedValue({ fields: [{ name: 'host.name' }, { name: '@timestamp' }] });
  });

  it('should return the names of the fields mapped in the alerts indices', async () => {
    const { result } = renderHook(
      () => useAlertsIndexFieldNames({ http, ruleTypeIds: ['siem.queryRule'], enabled: true }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.data).toEqual(new Set(['host.name', '@timestamp'])));
  });

  it('should request fields without recent values, since they are mapped and so sortable', async () => {
    const { result } = renderHook(
      () => useAlertsIndexFieldNames({ http, ruleTypeIds: ['siem.queryRule'], enabled: true }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.data).toBeDefined());

    expect(http.get).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        query: { rule_type_ids: ['siem.queryRule'], include_empty_fields: true },
      })
    );
  });

  it('should return the same Set across renders, so memoised columns do not recompute', async () => {
    const { result, rerender } = renderHook(
      () => useAlertsIndexFieldNames({ http, ruleTypeIds: ['siem.queryRule'], enabled: true }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.data).toBeDefined());
    const firstData = result.current.data;

    rerender();
    rerender();

    expect(result.current.data).toBe(firstData);
  });

  it('should not fetch when disabled', () => {
    renderHook(
      () => useAlertsIndexFieldNames({ http, ruleTypeIds: ['siem.queryRule'], enabled: false }),
      { wrapper }
    );

    expect(http.get).not.toHaveBeenCalled();
  });
});
