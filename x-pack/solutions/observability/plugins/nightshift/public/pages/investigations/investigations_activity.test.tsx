/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { InvestigationsActivity, useActivityView } from './investigations_activity';

const Harness = () => {
  const [view, setView] = useActivityView();
  return (
    <InvestigationsActivity
      view={view}
      onViewChange={setView}
      heatmap={<div data-test-subj="heatmapStub" />}
      bar={<div data-test-subj="barStub" />}
    />
  );
};

const renderHarness = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <Harness />
      </I18nProvider>
    </EuiProvider>
  );

describe('InvestigationsActivity', () => {
  beforeEach(() => window.localStorage.clear());

  it('starts on the heatmap', () => {
    renderHarness();

    expect(screen.getByTestId('heatmapStub')).toBeInTheDocument();
  });

  it('explains the chart from the help icon', async () => {
    renderHarness();

    fireEvent.mouseOver(screen.getByTestId('nightshiftInvestigationsActivityHelp'));

    expect(
      await screen.findByText(
        'The number of new investigations opened in the selected time period, by severity.'
      )
    ).toBeInTheDocument();
  });

  it('switches to the bar chart and remembers it', () => {
    const { unmount } = renderHarness();

    fireEvent.click(screen.getByTestId('nightshiftInvestigationsChartBar'));
    expect(screen.getByTestId('barStub')).toBeInTheDocument();

    unmount();
    renderHarness();
    expect(screen.getByTestId('barStub')).toBeInTheDocument();
  });
});
