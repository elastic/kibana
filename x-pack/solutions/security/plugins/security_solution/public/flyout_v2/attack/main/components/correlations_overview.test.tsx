/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { CorrelationsOverview } from './correlations_overview';
import { INSIGHTS_CORRELATIONS_TEST_ID } from '../constants/test_ids';
import { useAttackCorrelationsCounts } from '../hooks/use_attack_correlations_counts';

jest.mock('../hooks/use_attack_correlations_counts', () => ({
  useAttackCorrelationsCounts: jest.fn(),
}));

const renderWithEui = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <IntlProvider locale="en">{ui}</IntlProvider>
    </EuiProvider>
  );

describe('CorrelationsOverview (v2)', () => {
  const mockUseAttackCorrelationsCounts = jest.mocked(useAttackCorrelationsCounts);

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAttackCorrelationsCounts.mockReturnValue({
      alertsRelatedBySourceEvent: 0,
      alertsRelatedBySession: 0,
      alertsRelatedByAncestry: 0,
      loading: false,
      error: false,
    });
  });

  it('renders the section with the correlations test id', () => {
    renderWithEui(
      <CorrelationsOverview alertIds={['alert-1', 'alert-2']} onShowCorrelations={jest.fn()} />
    );

    expect(screen.getByTestId(`${INSIGHTS_CORRELATIONS_TEST_ID}Panel`)).toBeInTheDocument();
  });

  it('renders the Related alerts label', () => {
    renderWithEui(<CorrelationsOverview alertIds={['alert-1']} onShowCorrelations={jest.fn()} />);

    expect(screen.getByText('Related alerts')).toBeInTheDocument();
  });

  it('renders the related alerts count in a badge', () => {
    renderWithEui(
      <CorrelationsOverview alertIds={['alert-1', 'alert-2']} onShowCorrelations={jest.fn()} />
    );

    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('renders count of zero when alertIds is empty', () => {
    renderWithEui(<CorrelationsOverview alertIds={[]} onShowCorrelations={jest.fn()} />);

    expect(
      screen.getByTestId(`${INSIGHTS_CORRELATIONS_TEST_ID}RelatedAlertsButton`)
    ).toHaveTextContent('0');
  });

  it('renders count matching the length of alertIds', () => {
    renderWithEui(
      <CorrelationsOverview alertIds={['id-1', 'id-2', 'id-3']} onShowCorrelations={jest.fn()} />
    );

    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('renders a plain title and a Show correlations link on the right that invokes onShowCorrelations', () => {
    const onShowCorrelations = jest.fn();
    renderWithEui(
      <CorrelationsOverview alertIds={['alert-1']} onShowCorrelations={onShowCorrelations} />
    );

    expect(screen.getByTestId(`${INSIGHTS_CORRELATIONS_TEST_ID}TitleText`)).toHaveTextContent(
      'Correlations'
    );
    const link = screen.getByTestId(`${INSIGHTS_CORRELATIONS_TEST_ID}TitleLink`);
    expect(link).toHaveTextContent('Show correlations');
    link.click();
    expect(onShowCorrelations).toHaveBeenCalledTimes(1);
  });

  it('renders the alerts related by source event, session and ancestry', () => {
    mockUseAttackCorrelationsCounts.mockReturnValue({
      alertsRelatedBySourceEvent: 1,
      alertsRelatedBySession: 10,
      alertsRelatedByAncestry: 7,
      loading: false,
      error: false,
    });
    renderWithEui(
      <CorrelationsOverview alertIds={['a', 'b', 'c']} onShowCorrelations={jest.fn()} />
    );

    expect(screen.getByTestId(`${INSIGHTS_CORRELATIONS_TEST_ID}SourceEventText`)).toHaveTextContent(
      'Alerts related by source event'
    );
    expect(
      screen.getByTestId(`${INSIGHTS_CORRELATIONS_TEST_ID}SourceEventButton`)
    ).toHaveTextContent('1');
    expect(screen.getByTestId(`${INSIGHTS_CORRELATIONS_TEST_ID}SessionText`)).toHaveTextContent(
      'Alerts related by session'
    );
    expect(screen.getByTestId(`${INSIGHTS_CORRELATIONS_TEST_ID}SessionButton`)).toHaveTextContent(
      '10'
    );
    expect(screen.getByTestId(`${INSIGHTS_CORRELATIONS_TEST_ID}AncestryText`)).toHaveTextContent(
      'Alerts related by ancestry'
    );
    expect(screen.getByTestId(`${INSIGHTS_CORRELATIONS_TEST_ID}AncestryButton`)).toHaveTextContent(
      '7'
    );
  });

  it('passes alertIds to useAttackCorrelationsCounts', () => {
    const alertIds = ['id-1', 'id-2'];
    renderWithEui(<CorrelationsOverview alertIds={alertIds} onShowCorrelations={jest.fn()} />);

    expect(mockUseAttackCorrelationsCounts).toHaveBeenCalledWith(alertIds);
  });
});
