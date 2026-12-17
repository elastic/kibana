/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { ExternalSourcesPage } from './external_sources_page';

jest.mock('@kbn/app-header', () => ({
  AppHeader: ({
    title,
    badges = [],
  }: {
    title: string;
    badges?: Array<{ label: string; 'data-test-subj'?: string }>;
  }) => (
    <header>
      <h1>{title}</h1>
      {badges.map(({ label, 'data-test-subj': testSubj }) => (
        <span key={label} data-test-subj={testSubj}>
          {label}
        </span>
      ))}
    </header>
  ),
}));

jest.mock('../../hooks/use_fetch_external_sources', () => ({
  useFetchExternalSources: () => ({ data: [], isLoading: false, error: null }),
}));

jest.mock('../../components/external_sources/external_sources_table', () => ({
  ExternalSourcesTable: () => <div data-test-subj="externalSourcesTable" />,
}));

describe('ExternalSourcesPage', () => {
  it('shows the page title with an experimental badge next to it', () => {
    render(<ExternalSourcesPage />);

    expect(screen.getByText('External Sources')).toBeInTheDocument();
    expect(screen.getByTestId('alertingV2ExperimentalBadge')).toHaveTextContent('Experimental');
    expect(screen.getByTestId('externalSourcesTable')).toBeInTheDocument();
  });
});
