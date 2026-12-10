/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { JourneyTrail, journeyStepsOf } from './journey_trail';

const noIssues = { jsErrorPages: [], failedRequestPages: [], frustrationPages: [] };

describe('journeyStepsOf', () => {
  it('lists the pages of the journey, ending with the exit page when it is not the last', () => {
    expect(
      journeyStepsOf({
        journey: ['/', '/products'],
        entryPage: '/',
        exitPage: '/',
        ...noIssues,
      }).map(({ page }) => page)
    ).toEqual(['/', '/products', '/']);
    expect(
      journeyStepsOf({
        journey: ['/', '/products'],
        entryPage: '/',
        exitPage: '/products',
        ...noIssues,
      }).map(({ page }) => page)
    ).toEqual(['/', '/products']);
  });

  it('has the entry page for a session without a journey, and no step for one without pages', () => {
    expect(
      journeyStepsOf({ journey: [], entryPage: '/cart', exitPage: null, ...noIssues })
    ).toEqual([{ page: '/cart', issues: [] }]);
    expect(journeyStepsOf({ journey: [], entryPage: null, exitPage: null, ...noIssues })).toEqual(
      []
    );
  });

  it('tells what happened on each page', () => {
    expect(
      journeyStepsOf({
        journey: ['/', '/checkout', '/pay'],
        entryPage: '/',
        exitPage: '/pay',
        jsErrorPages: ['/checkout'],
        failedRequestPages: ['/checkout', '/pay'],
        frustrationPages: ['/pay'],
      })
    ).toEqual([
      { page: '/', issues: [] },
      { page: '/checkout', issues: ['jsError', 'failedRequest'] },
      { page: '/pay', issues: ['failedRequest', 'frustration'] },
    ]);
  });
});

describe('JourneyTrail', () => {
  const renderTrail = (steps: Parameters<typeof JourneyTrail>[0]['steps']) =>
    render(
      <I18nProvider>
        <EuiProvider>
          <JourneyTrail steps={steps} />
        </EuiProvider>
      </I18nProvider>
    );

  it('draws every step, and marks the ones where something went wrong', () => {
    renderTrail([
      { page: '/cart', issues: [] },
      { page: '/checkout', issues: ['jsError'] },
      { page: '/', issues: [] },
    ]);

    const steps = screen.getAllByTestId('digitalExperienceSessionJourneyStep');
    expect(steps.map(({ textContent }) => textContent)).toEqual(['/cart', '/checkout', '/']);
    expect(steps.map((step) => step.getAttribute('data-marked'))).toEqual([null, 'true', null]);
    expect(screen.getByTestId('digitalExperienceSessionJourney')).toHaveAccessibleName(
      '/cart → /checkout → /'
    );
  });

  it('draws a dash for a session without pages', () => {
    renderTrail([]);

    expect(screen.queryByTestId('digitalExperienceSessionJourney')).not.toBeInTheDocument();
  });
});
