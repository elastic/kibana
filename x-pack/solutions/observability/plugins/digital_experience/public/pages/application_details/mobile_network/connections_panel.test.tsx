/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { MobileConnection } from '../../../../common/types/network';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { ConnectionsPanel } from './connections_panel';

jest.mock('../../../hooks/use_kibana_services');

// E11: wifi, and cellular through two carriers.
const CONNECTIONS: MobileConnection[] = [
  { connectionType: 'wifi', carrier: null, count: 60, p95Ms: 120, failureRate: 0 },
  { connectionType: 'cellular', carrier: 'Orange', count: 20, p95Ms: 400, failureRate: 0.1 },
  { connectionType: 'cellular', carrier: 'Vodafone', count: 10, p95Ms: 500, failureRate: null },
];

const renderPanel = (connections: MobileConnection[]) =>
  render(<ConnectionsPanel connections={connections} isLoading={false} />, {
    wrapper: EuiProvider,
  });

beforeEach(() => {
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('ConnectionsPanel', () => {
  it('shows a row per connection type and carrier, with the empty marker where there is no carrier (E11)', () => {
    renderPanel(CONNECTIONS);

    const [wifi, orange, vodafone] = screen.getAllByRole('row').slice(1);
    expect(within(wifi).getByText('wifi')).toBeInTheDocument();
    expect(within(wifi).queryByText('Orange')).toBeNull();
    expect(within(wifi).getByText('60')).toBeInTheDocument();
    expect(within(wifi).getByText('—')).toBeInTheDocument();
    expect(within(orange).getByText('cellular')).toBeInTheDocument();
    expect(within(orange).getByText('Orange')).toBeInTheDocument();
    expect(within(vodafone).getByText('Vodafone')).toBeInTheDocument();
  });

  it('shows the failure rate, and the empty marker where there is none', () => {
    renderPanel(CONNECTIONS);

    const rates = screen.getAllByTestId('digitalExperienceMobileNetworkConnectionFailureRate');
    expect(rates).toHaveLength(2);
    expect(rates[1]).toHaveTextContent('10%');
  });

  it('says there are no requests without connections', () => {
    renderPanel([]);

    expect(screen.getByText('No HTTP requests in this time range.')).toBeInTheDocument();
  });
});
