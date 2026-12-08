/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { TeamCoverageBanner } from './team_coverage_banner';

const renderBanner = (props: React.ComponentProps<typeof TeamCoverageBanner>) =>
  render(
    <I18nProvider>
      <TeamCoverageBanner {...props} />
    </I18nProvider>
  );

describe('TeamCoverageBanner', () => {
  it('says how many investigations have no team', () => {
    const onReview = jest.fn();
    renderBanner({ noTeam: 128, onReview });

    expect(screen.getByText('128 investigations have no team')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftInvestigationsTeamBannerReview'));
    expect(onReview).toHaveBeenCalledTimes(1);
  });

  it('is hidden at zero', () => {
    const { container } = renderBanner({ noTeam: 0, onReview: jest.fn() });

    expect(container).toBeEmptyDOMElement();
  });
});
