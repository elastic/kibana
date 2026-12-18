/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { TestProviders } from '../../mock';
import { createStartServicesMock } from '../../lib/kibana/kibana_react.mock';
import { useInvestigateInTimeline } from './use_investigate_in_timeline';

jest.mock('react-redux-v7', () => ({
  ...jest.requireActual('react-redux-v7'),
  useDispatch: () => jest.fn(),
}));
jest.mock('../../../data_view_manager/hooks/use_data_view', () => ({
  useDataView: jest.fn().mockReturnValue({ dataView: {} }),
}));
jest.mock('../../../data_view_manager/hooks/use_selected_patterns', () => ({
  useSelectedPatterns: jest.fn().mockReturnValue([]),
}));
jest.mock('../../../data_view_manager/hooks/use_select_data_view', () => ({
  useSelectDataView: jest.fn().mockReturnValue(jest.fn()),
}));
jest.mock('../../../data_view_manager/hooks/use_signal_index_name', () => ({
  useSignalIndexName: jest.fn().mockReturnValue('.alerts-security.alerts-default'),
}));
jest.mock('../../../data_view_manager/hooks/use_security_default_patterns', () => ({
  useSecurityDefaultPatterns: jest.fn().mockReturnValue({ id: 'security-solution-default' }),
}));
jest.mock('../../../timelines/hooks/use_create_timeline', () => ({
  useCreateTimeline: jest.fn().mockReturnValue(jest.fn()),
}));

const query = { query: 'host.name: "host-1"', language: 'kuery' };

describe('useInvestigateInTimeline', () => {
  const startServices = createStartServicesMock();
  const wrapper = ({ children }: React.PropsWithChildren) => (
    <TestProviders startServices={startServices}>{children}</TestProviders>
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reports the entry point once per call', async () => {
    const { result } = renderHook(
      () => useInvestigateInTimeline({ entryPoint: 'entity_flyout_take_action' }),
      { wrapper }
    );

    await act(() => result.current.investigateInTimeline({ query }));

    expect(startServices.telemetry.reportEvent).toHaveBeenCalledTimes(1);
    expect(startServices.telemetry.reportEvent).toHaveBeenCalledWith('Investigate Action Clicked', {
      entryPoint: 'entity_flyout_take_action',
    });
  });

  it('reports nothing when the caller passes no entry point', async () => {
    const { result } = renderHook(() => useInvestigateInTimeline({ entryPoint: null }), {
      wrapper,
    });

    await act(() => result.current.investigateInTimeline({ query }));

    expect(startServices.telemetry.reportEvent).not.toHaveBeenCalled();
  });
});
