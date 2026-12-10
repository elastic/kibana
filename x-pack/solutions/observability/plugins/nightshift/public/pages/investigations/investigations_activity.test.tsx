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
import { InvestigationsActivity } from './investigations_activity';

const renderActivity = (
  groupBy: 'severity' | 'service' = 'severity',
  onGroupByChange = jest.fn()
) => {
  render(
    <EuiProvider>
      <I18nProvider>
        <InvestigationsActivity
          groupBy={groupBy}
          onGroupByChange={onGroupByChange}
          heatmap={<div data-test-subj="heatmapStub" />}
        />
      </I18nProvider>
    </EuiProvider>
  );
  return onGroupByChange;
};

describe('InvestigationsActivity', () => {
  it('shows only the heatmap, with no chart type switch', () => {
    renderActivity();

    expect(screen.getByTestId('heatmapStub')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftInvestigationsChartBar')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftInvestigationsChartHeatmap')).not.toBeInTheDocument();
  });

  it('explains the chart from the help icon', async () => {
    renderActivity();

    fireEvent.mouseOver(screen.getByTestId('nightshiftInvestigationsActivityHelp'));

    expect(
      await screen.findByText(
        'The number of new investigations opened in the selected time period, by severity.'
      )
    ).toBeInTheDocument();
  });

  it('groups by severity or service, and says which', () => {
    const onGroupByChange = renderActivity('service');

    expect(screen.getByTestId('nightshiftInvestigationsActivityBy')).toHaveTextContent(
      'by service'
    );
    fireEvent.click(screen.getByTestId('nightshiftInvestigationsGroupSeverity'));
    expect(onGroupByChange).toHaveBeenCalledWith('severity');
  });
});
