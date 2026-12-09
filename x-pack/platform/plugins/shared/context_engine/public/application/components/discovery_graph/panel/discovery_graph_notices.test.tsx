/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen } from '@testing-library/react';
import React from 'react';
import type { DiscoveryGraphNotice } from './discovery_graph_notices';
import { DiscoveryGraphNotices } from './discovery_graph_notices';

const renderNotices = (notices: readonly DiscoveryGraphNotice[]) =>
  render(<DiscoveryGraphNotices notices={notices} />);

describe('DiscoveryGraphNotices', () => {
  it('renders a danger callout with title and body', () => {
    renderNotices([
      {
        id: 'error-1',
        severity: 'danger',
        title: 'Load failed',
        body: 'Network timeout',
        'data-test-subj': 'contextDiscoveryGraphKiListError',
      },
    ]);

    const callout = screen.getByTestId('contextDiscoveryGraphKiListError');
    expect(callout).toHaveTextContent('Load failed');
    expect(callout).toHaveTextContent('Network timeout');
  });

  it('renders a warning callout with title only', () => {
    renderNotices([
      {
        id: 'cap-1',
        severity: 'warning',
        title: 'Partial list',
        'data-test-subj': 'contextDiscoveryGraphKiListCap',
      },
    ]);

    const callout = screen.getByTestId('contextDiscoveryGraphKiListCap');
    expect(callout).toHaveTextContent('Partial list');
  });
});
