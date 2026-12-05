/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { configure, render, screen, waitFor } from '@testing-library/react';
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

configure({ asyncUtilTimeout: 2000 });

const mockGetFilterValues = jest.fn();

const CLOUD_PROVIDER = 'entityInventoryAttributeFilter-cloud.provider';
const OS_TYPE = 'entityInventoryAttributeFilter-os.type';

const answer = (values: string[], truncated = false): AttributeValuesResponse => ({
  values,
  invalidSelections: [],
  truncated,
  errors: [],
  timings: TIMINGS_FIXTURE,
});

// `cloud.provider` has more values than the list holds, `os.type` has them all.
const answerByAttribute = async ({
  attribute,
  search,
}: {
  attribute: string;
  search?: string;
}) => {
  if (attribute === 'cloud.provider') {
    return search ? answer(['azure']) : answer(['aws', 'azure'], true);
  }
  return answer(['linux', 'windows']);
};

const requestsOf = (attribute: string) =>
  mockGetFilterValues.mock.calls.filter(([body]) => body.attribute === attribute);

const searchRequestsOf = (attribute: string) =>
  requestsOf(attribute).filter(([body]) => body.search !== undefined);

const Controls = () => {
  const [selection, setSelection] = useState<FilterControlsSelection>({
    category: 'hosts',
    attributes: {},
  });

  return (
    <EntityInventoryFilterControls
      typeDefinitions={types}
      pageCategory="hosts"
      timeRange={{ from: '2026-12-02T11:32:00.000Z', to: '2026-12-02T11:47:00.000Z' }}
      selection={selection}
      onSelectionChange={setSelection}
    />
  );
};

const renderControls = () => {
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
};

describe('the search of the attribute filters', () => {
  beforeEach(() => {
    mockGetFilterValues.mockReset();
    mockGetFilterValues.mockImplementation(answerByAttribute);
  });

  describe('a list that the engine cut', () => {
    it('says that the list is cut', async () => {
      renderControls();
      await waitFor(() => expect(requestsOf('cloud.provider')).toHaveLength(1));

      await userEvent.click(screen.getByTestId(CLOUD_PROVIDER));

      expect(await screen.findByTestId(`${CLOUD_PROVIDER}Hint`)).toHaveTextContent(
        'Showing the first 2 values. Type to search for more.'
      );
    });

    it('asks the server for the text once the typing pauses, and lists what it finds', async () => {
      renderControls();
      await waitFor(() => expect(requestsOf('cloud.provider')).toHaveLength(1));
      await userEvent.click(screen.getByTestId(CLOUD_PROVIDER));

      await userEvent.click(screen.getByPlaceholderText('Search'));
      await userEvent.paste('AZ');

      await waitFor(() => expect(searchRequestsOf('cloud.provider')).toHaveLength(1));
      expect(searchRequestsOf('cloud.provider')[0][0].search).toBe('az');
      expect(await screen.findByRole('option', { name: /^azure/ })).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.queryByTestId(`${CLOUD_PROVIDER}Hint`)).not.toBeInTheDocument()
      );
    });

    it('goes back to the list without a new request when the text is cleared', async () => {
      renderControls();
      await waitFor(() => expect(requestsOf('cloud.provider')).toHaveLength(1));
      await userEvent.click(screen.getByTestId(CLOUD_PROVIDER));
      const search = screen.getByPlaceholderText('Search');
      await userEvent.click(search);
      await userEvent.paste('az');
      await waitFor(() => expect(searchRequestsOf('cloud.provider')).toHaveLength(1));

      await userEvent.clear(search);

      expect(await screen.findByRole('option', { name: /^aws/ })).toBeInTheDocument();
      expect(requestsOf('cloud.provider')).toHaveLength(2);
    });
  });

  describe('a list that has every value', () => {
    it('filters in the browser and sends no search to the server', async () => {
      renderControls();
      await waitFor(() => expect(requestsOf('os.type')).toHaveLength(1));
      await userEvent.click(screen.getByTestId(OS_TYPE));

      await userEvent.type(screen.getByPlaceholderText('Search'), 'LI');

      expect(await screen.findByRole('option', { name: /^linux/ })).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'windows' })).not.toBeInTheDocument();
      expect(searchRequestsOf('os.type')).toHaveLength(0);
      expect(requestsOf('os.type')).toHaveLength(1);
    });

    it('shows no hint', async () => {
      renderControls();
      await waitFor(() => expect(requestsOf('os.type')).toHaveLength(1));

      await userEvent.click(screen.getByTestId(OS_TYPE));

      expect(screen.queryByTestId(`${OS_TYPE}Hint`)).not.toBeInTheDocument();
    });
  });
});
