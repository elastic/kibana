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

const Harness = ({ onClear = jest.fn(), label }: { onClear?: () => void; label?: string }) => {
  const [view, setView] = useActivityView();
  return (
    <InvestigationsActivity
      view={view}
      onViewChange={setView}
      selectionLabel={label}
      onClearSelection={onClear}
      heatmap={<div data-test-subj="heatmapStub" />}
      bar={<div data-test-subj="barStub" />}
    />
  );
};

const renderHarness = (props: React.ComponentProps<typeof Harness> = {}) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <Harness {...props} />
      </I18nProvider>
    </EuiProvider>
  );

describe('InvestigationsActivity', () => {
  beforeEach(() => window.localStorage.clear());

  it('starts on the heatmap with its hint', () => {
    renderHarness();

    expect(screen.getByTestId('heatmapStub')).toBeInTheDocument();
    expect(screen.getByText(/Click a square/)).toBeInTheDocument();
  });

  it('switches to the bar chart and remembers it', () => {
    const { unmount } = renderHarness();

    fireEvent.click(screen.getByTestId('nightshiftInvestigationsChartBar'));
    expect(screen.getByTestId('barStub')).toBeInTheDocument();
    expect(screen.getByText(/Drag across the bars/)).toBeInTheDocument();

    unmount();
    renderHarness();
    expect(screen.getByTestId('barStub')).toBeInTheDocument();
  });

  it('shows what a clicked square filters to, and clears it', () => {
    const onClear = jest.fn();
    renderHarness({ onClear, label: 'Critical · Wed 3 Dec 12:00–18:00' });

    expect(screen.getByTestId('nightshiftInvestigationsActivitySelection')).toHaveTextContent(
      'Critical · Wed 3 Dec 12:00–18:00'
    );
    fireEvent.click(screen.getByLabelText('Show all investigations again'));
    expect(onClear).toHaveBeenCalled();
  });
});
