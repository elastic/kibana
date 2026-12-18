/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { AttributeValuesResponse } from '@kbn/entity-inventory-plugin/common';
import { typesFixture as types } from '../../__fixtures__/types';
import { TIMINGS_FIXTURE } from '../../performance_overlay/__fixtures__/list_diagnostics';
import { createFixtureEntityInventoryApiClient } from '../../../__fixtures__/inventory_client';
import { createAppServicesMock } from '../../../mocks';
import type { FilterControlsSelection } from '../utils/selection';
import { EntityInventoryFilterControls } from './entity_inventory_filter_controls';

const mockGetFilterValues = jest.fn();

const valuesOf = (attribute: string): AttributeValuesResponse => ({
  values: attribute === 'os.type' ? ['linux', 'windows'] : ['aws', 'gcp'],
  invalidSelections: [],
  truncated: false,
  errors: [],
  timings: TIMINGS_FIXTURE,
});

const requestsOf = (attribute: string) =>
  mockGetFilterValues.mock.calls.filter(([body]) => body.attribute === attribute).length;

const Controls = () => {
  const [selection, setSelection] = useState<FilterControlsSelection>({
    category: 'hosts',
    attributes: {},
  });

  return (
    <>
      <button
        data-test-subj="selectLinux"
        onClick={() => setSelection({ category: 'hosts', attributes: { 'os.type': ['linux'] } })}
      />
      <button
        data-test-subj="clearSelection"
        onClick={() => setSelection({ category: 'hosts', attributes: {} })}
      />
      <EntityInventoryFilterControls
        typeDefinitions={types}
        pageCategory="hosts"
        timeRange={{ from: '2026-12-02T11:32:00.000Z', to: '2026-12-02T11:47:00.000Z' }}
        selection={selection}
        onSelectionChange={setSelection}
      />
    </>
  );
};

describe('the attribute values cache in the filter controls', () => {
  beforeEach(() => {
    mockGetFilterValues.mockReset();
    mockGetFilterValues.mockImplementation(async ({ attribute }) => valuesOf(attribute));
  });

  it('asks again only for a combination of filters it has not seen, while a value is selected and cleared', async () => {
    const services = createAppServicesMock({
      inventoryApi: {
        ...createFixtureEntityInventoryApiClient(),
        getFilterValues: mockGetFilterValues,
      },
    });
    render(
      <KibanaContextProvider services={services}>
        <QueryClientProvider client={new QueryClient()}>
          <Controls />
        </QueryClientProvider>
      </KibanaContextProvider>
    );
    await waitFor(() => expect(requestsOf('os.type')).toBe(1));
    await waitFor(() => expect(requestsOf('cloud.provider')).toBe(1));

    await userEvent.click(screen.getByTestId('selectLinux'));
    await waitFor(() => expect(requestsOf('cloud.provider')).toBe(2));

    await userEvent.click(screen.getByTestId('clearSelection'));
    await userEvent.click(screen.getByTestId('selectLinux'));
    await userEvent.click(screen.getByTestId('clearSelection'));
    await act(async () => {});

    expect(requestsOf('cloud.provider')).toBe(2);
    expect(requestsOf('os.type')).toBe(1);
  });
});
