/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { ProcessEvent } from '@kbn/session-view-plugin/common';
import { DetailPanelAlertTab, useFetchSessionViewAlerts } from '@kbn/session-view-plugin/public';
import { AlertsTab } from './alerts_tab';

jest.mock('@kbn/session-view-plugin/public', () => ({
  useFetchSessionViewAlerts: jest.fn(),
  DetailPanelAlertTab: jest.fn(() => <div data-test-subj="mockDetailPanelAlertTab" />),
}));

const onJumpToEvent = jest.fn();
const onShowAlertDetails = jest.fn();
const fetchNextPage = jest.fn();

const renderAlertsTab = () =>
  render(
    <AlertsTab
      investigatedAlertId="alert-id"
      sessionEntityId="session-entity-id"
      sessionStartTime="2024-01-01T00:00:00.000Z"
      onJumpToEvent={onJumpToEvent}
      onShowAlertDetails={onShowAlertDetails}
    />
  );

const mockFetchResult = (value: Partial<ReturnType<typeof useFetchSessionViewAlerts>>) =>
  jest
    .mocked(useFetchSessionViewAlerts)
    .mockReturnValue(value as ReturnType<typeof useFetchSessionViewAlerts>);

describe('<AlertsTab />', () => {
  beforeEach(() => jest.clearAllMocks());

  it('fetches the alerts of the session', () => {
    mockFetchResult({ data: undefined, fetchNextPage, isFetching: false, hasNextPage: false });
    renderAlertsTab();

    expect(useFetchSessionViewAlerts).toHaveBeenCalledWith(
      'session-entity-id',
      '2024-01-01T00:00:00.000Z',
      'alert-id'
    );
  });

  it('flattens the events of every fetched page and forwards the fetch state', () => {
    const event1 = { '@timestamp': '1' } as ProcessEvent;
    const event2 = { '@timestamp': '2' } as ProcessEvent;
    const event3 = { '@timestamp': '3' } as ProcessEvent;
    mockFetchResult({
      data: { pages: [{ events: [event1, event2] }, { events: [event3] }], pageParams: [] },
      fetchNextPage,
      isFetching: true,
      hasNextPage: true,
    } as unknown as Partial<ReturnType<typeof useFetchSessionViewAlerts>>);

    renderAlertsTab();

    expect(DetailPanelAlertTab).toHaveBeenCalledWith(
      {
        alerts: [event1, event2, event3],
        isFetchingAlerts: true,
        hasNextPageAlerts: true,
        fetchNextPageAlerts: fetchNextPage,
        onJumpToEvent,
        onShowAlertDetails,
        investigatedAlertId: 'alert-id',
      },
      expect.anything()
    );
  });

  it('passes an empty list of alerts when nothing has been fetched yet', () => {
    mockFetchResult({ data: undefined, fetchNextPage, isFetching: true, hasNextPage: undefined });

    renderAlertsTab();

    expect(jest.mocked(DetailPanelAlertTab).mock.calls[0][0]).toEqual(
      expect.objectContaining({ alerts: [], isFetchingAlerts: true })
    );
  });
});
