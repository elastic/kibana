/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CompleteDataStreamsBoostProfile } from '../../../common/types';
import { BoostTimeline } from './boost_timeline';

const profile: CompleteDataStreamsBoostProfile = {
  name: 'logs',
  is_builtin: false,
  type: 'data_streams',
  recent: { min_boost: 2, max_boost: 5000, max_age: '7d' },
  standard: { min_boost: 1, max_boost: 10, max_age: '30d' },
  background: { min_boost: 0, max_boost: 1 },
};

describe('BoostTimeline', () => {
  it('shows the periods with their boundary ages and no end label', () => {
    render(<BoostTimeline profile={profile} />);

    expect(screen.getByTestId('searchBoostTimeline-period-recent')).toHaveTextContent('Recent');
    expect(screen.getByTestId('searchBoostTimeline-period-standard')).toHaveTextContent('Standard');
    expect(screen.getByTestId('searchBoostTimeline-period-background')).toHaveTextContent(
      'Background'
    );
    expect(screen.getByTestId('searchBoostTimeline-tick-standard')).toHaveTextContent('7d');
    expect(screen.getByTestId('searchBoostTimeline-tick-background')).toHaveTextContent('30d');
    expect(screen.queryByTestId('searchBoostTimeline-retention')).not.toBeInTheDocument();
  });

  it('leaves skipped periods out', () => {
    render(
      <BoostTimeline profile={{ ...profile, standard: { ...profile.standard, max_age: '7d' } }} />
    );

    expect(screen.queryByTestId('searchBoostTimeline-period-standard')).not.toBeInTheDocument();
    expect(screen.getByTestId('searchBoostTimeline-tick-background')).toHaveTextContent('7d');
  });

  it('shows the boost of a period in its tooltip', async () => {
    render(<BoostTimeline profile={profile} />);

    await userEvent.hover(screen.getByTestId('searchBoostTimeline-period-recent'));

    expect(await screen.findByRole('tooltip')).toHaveTextContent('2–5,000 boost');
  });

  it('shows no sizes unless they are passed in', () => {
    render(<BoostTimeline profile={profile} />);

    expect(screen.queryByTestId('searchBoostTimeline-period-recent-size')).not.toBeInTheDocument();
  });

  it('shows the data in each period below its name', () => {
    render(
      <BoostTimeline
        profile={profile}
        sizes={{ recent: 12_884_901_888, standard: 1_572_864, background: 0 }}
      />
    );

    expect(screen.getByTestId('searchBoostTimeline-period-recent-size')).toHaveTextContent('12 GB');
    expect(screen.getByTestId('searchBoostTimeline-period-standard-size')).toHaveTextContent(
      '1.5 MB'
    );
    expect(screen.getByTestId('searchBoostTimeline-period-background-size')).toHaveTextContent(
      '0 B'
    );
  });

  it('shows a dash for each period that has no size', () => {
    render(<BoostTimeline profile={profile} sizes={{ recent: 1_048_576 }} />);

    expect(screen.getByTestId('searchBoostTimeline-period-recent-size')).toHaveTextContent('1 MB');
    expect(screen.getByTestId('searchBoostTimeline-period-standard-size')).toHaveTextContent('—');
    expect(screen.getByTestId('searchBoostTimeline-period-background-size')).toHaveTextContent('—');
  });
});
