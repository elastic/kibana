/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider, getFlyoutManagerStore } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fetchClassicAlertById } from '@kbn/alerting-v2-episodes-ui/classic_alerts/apis/fetch_classic_alert_by_id';
import { AlertEpisodeDetailsFlyout } from '@kbn/alerting-v2-episodes-ui/components/details/details_flyout';
import { CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY } from '@kbn/agent-builder-browser';
import type { SubjectServices } from './subject_services';
import { SubjectDetailsFlyout } from './subject_details_flyout';

// The test-env build stubs `EuiFlyout`; the real one registers in the flyout manager store.
jest.mock('@elastic/eui', () =>
  jest.requireActual(
    require.resolve('@elastic/eui/package.json').replace('package.json', 'lib/index.js')
  )
);

jest.mock('@kbn/alerting-v2-episodes-ui/classic_alerts/apis/fetch_classic_alert_by_id', () => ({
  fetchClassicAlertById: jest.fn(),
}));

jest.mock('@kbn/alerting-v2-episodes-ui/components/details/details_flyout', () => ({
  AlertEpisodeDetailsFlyout: jest.fn(({ episodeId }: { episodeId: string }) => (
    <div data-test-subj="episodeFlyoutStub">{episodeId}</div>
  )),
}));

const fetchAlert = fetchClassicAlertById as jest.MockedFunction<typeof fetchClassicAlertById>;
const episodeFlyout = jest.mocked(AlertEpisodeDetailsFlyout);

const present = {} as never;

const episodeServices: SubjectServices = {
  http: present,
  application: present,
  uiSettings: present,
  userProfile: present,
  notifications: present,
  charts: present,
  data: present,
  dataViews: present,
  expressions: present,
  spaces: present,
  unifiedDocViewer: present,
};

const renderFlyout = (props: Partial<React.ComponentProps<typeof SubjectDetailsFlyout>> = {}) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <SubjectDetailsFlyout
          alertId="alert-1"
          onClose={jest.fn()}
          services={{ http: present }}
          {...props}
        />
      </I18nProvider>
    </EuiProvider>
  );

describe('SubjectDetailsFlyout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows a classic alert in a flyout, and opens its details page in place', async () => {
    fetchAlert.mockResolvedValue({
      'kibana.alert.rule.name': ['High latency'],
      'kibana.alert.status': ['active'],
      'kibana.alert.reason': ['p99 above 500 ms'],
      'kibana.alert.duration.us': [120_000_000],
    } as never);

    const navigateToUrl = jest.fn();
    renderFlyout({
      detailsHref: '/app/observability/alerts/alert-1',
      services: { http: present, application: { navigateToUrl } as never },
    });

    await waitFor(() =>
      expect(screen.getByTestId('investigationSubjectAlertFlyoutTitle')).toHaveTextContent(
        'High latency'
      )
    );
    const overview = screen.getByTestId('investigationSubjectAlertFlyoutOverview');
    expect(overview).toHaveTextContent('p99 above 500 ms');
    expect(overview).toHaveTextContent('120,000 ms');
    fireEvent.click(screen.getByTestId('investigationSubjectAlertFlyoutViewDetails'));
    expect(navigateToUrl).toHaveBeenCalledWith('/app/observability/alerts/alert-1');
  });

  it('opens a classic alert in the conversation details flyout history group', async () => {
    fetchAlert.mockResolvedValue({ 'kibana.alert.rule.name': ['High latency'] } as never);

    renderFlyout();

    await waitFor(() =>
      expect(screen.getByTestId('investigationSubjectAlertFlyoutTitle')).toHaveTextContent(
        'High latency'
      )
    );
    expect(getFlyoutManagerStore().getState().sessions.at(-1)?.historyKey).toBe(
      CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY
    );
  });

  it('shows an error when the alert cannot be loaded', async () => {
    fetchAlert.mockRejectedValue(new Error('Classic alert not found: alert-1'));

    renderFlyout();

    await waitFor(() =>
      expect(screen.getByTestId('investigationSubjectAlertFlyoutError')).toBeInTheDocument()
    );
  });

  it('shows an alerting v2 alert in the shared episode flyout', () => {
    renderFlyout({ alertId: 'episode-1', source: 'universal', services: episodeServices });

    expect(screen.getByTestId('episodeFlyoutStub')).toHaveTextContent('episode-1');
    expect(fetchAlert).not.toHaveBeenCalled();
    expect(episodeFlyout.mock.calls[0][0].historyKey).toBe(CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY);
  });

  it('renders nothing for a v2 alert when an episode flyout service is missing', () => {
    const { container } = renderFlyout({
      alertId: 'episode-1',
      source: 'universal',
      services: { ...episodeServices, spaces: undefined },
    });

    expect(container).toBeEmptyDOMElement();
  });

  it('shows the flyout registered for the alert source, handing it the alert and its details link', () => {
    const snapshot = { source: 'elastic.example', data: { event_id: 'event-1' } };
    const onClose = jest.fn();
    const Registered = jest.fn(({ alertId }: { alertId: string }) => (
      <div data-test-subj="registeredFlyoutStub">{alertId}</div>
    ));
    const getAlertFlyout = jest.fn(() => Registered);

    renderFlyout({
      alertId: 'episode-1',
      source: 'elastic.example',
      snapshot,
      detailsHref: '/app/observability/alerts/episode-1',
      onClose,
      services: { ...episodeServices, getAlertFlyout },
    });

    expect(getAlertFlyout).toHaveBeenCalledWith('elastic.example', snapshot);
    expect(screen.getByTestId('registeredFlyoutStub')).toHaveTextContent('episode-1');
    expect(Registered.mock.calls[0][0]).toEqual({
      alertId: 'episode-1',
      snapshot,
      detailsHref: '/app/observability/alerts/episode-1',
      historyKey: CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY,
      onClose,
    });
    expect(screen.queryByTestId('episodeFlyoutStub')).not.toBeInTheDocument();
  });

  it('falls back to the episode flyout when no flyout is registered for the source', () => {
    renderFlyout({
      alertId: 'episode-1',
      source: 'universal',
      services: { ...episodeServices, getAlertFlyout: () => undefined },
    });

    expect(screen.getByTestId('episodeFlyoutStub')).toHaveTextContent('episode-1');
  });
});
