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
import { OpenEvidenceContext, SignalBadges } from './signal_badges';

const signals = [
  {
    type: 'logs',
    last_seen: new Date().toISOString(),
    datasets: [{ dataset: 'checkout.logs', last_seen: new Date().toISOString() }],
  },
  { type: 'traces', last_seen: new Date().toISOString(), datasets: [] },
];

const wrap = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>{ui}</I18nProvider>
    </EuiProvider>
  );

describe('SignalBadges', () => {
  it('shows one badge per signal, traces first, and none for a signal not seen', () => {
    wrap(<SignalBadges types={['logs', 'traces']} signals={signals} testSubject="sig" />);
    expect(screen.getByTestId('sig')).toHaveTextContent('TracesLogs');
    expect(screen.queryByTestId('sig-metrics')).not.toBeInTheDocument();
  });

  it('opens the Evidence tab on Elasticsearch when a badge is clicked', () => {
    const open = jest.fn();
    wrap(
      <OpenEvidenceContext.Provider value={open}>
        <SignalBadges types={['logs']} signals={signals} testSubject="sig" />
      </OpenEvidenceContext.Provider>
    );
    fireEvent.click(screen.getByTestId('sig-logs'));
    expect(open).toHaveBeenCalledWith('elasticsearch');
  });
});
