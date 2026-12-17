/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';

import type { ActivityFeedCount } from './activity_collapse_context';
import {
  ActivityCollapseControls,
  ActivityCollapseProvider,
  useRegisterActivityFeedCount,
} from './activity_collapse_context';

const Feed = (feedCount: ActivityFeedCount) => {
  useRegisterActivityFeedCount(feedCount);
  return null;
};

const renderWithFeed = (feedCount: ActivityFeedCount) =>
  render(
    <ActivityCollapseProvider>
      <ActivityCollapseControls />
      <Feed {...feedCount} />
    </ActivityCollapseProvider>
  );

describe('ActivityCollapseControls feed count', () => {
  it('says how many activities are shown when some are hidden', () => {
    renderWithFeed({ hidden: 990, total: 1031 });

    expect(screen.getByTestId('case-user-actions-showing-count')).toHaveTextContent(
      'Showing 41 of 1,031 activities'
    );
  });

  it('says nothing when every activity is shown', () => {
    renderWithFeed({ hidden: 0, total: 61 });

    expect(screen.queryByTestId('case-user-actions-showing-count')).not.toBeInTheDocument();
  });

  it('removes the count when the feed unmounts', () => {
    const { rerender } = renderWithFeed({ hidden: 10, total: 20 });
    expect(screen.getByTestId('case-user-actions-showing-count')).toBeInTheDocument();

    rerender(
      <ActivityCollapseProvider>
        <ActivityCollapseControls />
      </ActivityCollapseProvider>
    );

    expect(screen.queryByTestId('case-user-actions-showing-count')).not.toBeInTheDocument();
  });
});
