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
import { SESSIONS_JOURNEY_SIZE } from '../../../../common/sessions';
import { JourneyDetails, JourneyTrail, journeyStepsOf } from './journey_trail';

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
  const renderTrail = (pages: string[]) =>
    render(
      <I18nProvider>
        <EuiProvider>
          <JourneyTrail
            steps={pages.map((page) => ({ page, issues: [] }))}
            expanded={false}
            onToggle={jest.fn()}
          />
        </EuiProvider>
      </I18nProvider>
    );

  it('shows only the endpoints and counts all distinct pages', () => {
    renderTrail(['/cart', '/checkout', '/']);
    const toggle = screen.getByRole('button');
    expect(toggle).toHaveTextContent('/cart → /');
    expect(toggle).toHaveTextContent('3 pages');
    expect(toggle).not.toHaveTextContent('/checkout');
  });

  it('shows a single path only once', () => {
    renderTrail(['/checkout']);
    const toggle = screen.getByRole('button');
    expect(toggle).toHaveTextContent('1 page');
    expect(toggle).not.toHaveTextContent('→');
  });

  it('does not count a return to the entry page twice', () => {
    renderTrail(['/', '/cart', '/']);
    expect(screen.getByRole('button')).toHaveTextContent('/ → /');
    expect(screen.getByRole('button')).toHaveTextContent('2 pages');
  });

  it('marks capped counts as lower bounds, including a distinct exit page', () => {
    const paths = Array.from({ length: SESSIONS_JOURNEY_SIZE }, (_, index) => `/${index}`);
    const { unmount } = renderTrail([...paths, '/0']);
    expect(screen.getByRole('button')).toHaveTextContent(`${SESSIONS_JOURNEY_SIZE}+ pages`);
    unmount();
    renderTrail([...paths, '/done']);
    expect(screen.getByRole('button')).toHaveTextContent(`${SESSIONS_JOURNEY_SIZE + 1}+ pages`);
  });

  it('keeps the full paths and issue attribution in the expanded list', () => {
    render(
      <I18nProvider>
        <EuiProvider>
          <JourneyDetails
            steps={[
              { page: '/cart', issues: [] },
              { page: '/checkout', issues: ['jsError'] },
              { page: '/', issues: [] },
            ]}
          />
        </EuiProvider>
      </I18nProvider>
    );
    const steps = screen.getAllByTestId('digitalExperienceSessionJourneyStep');
    expect(steps.map(({ textContent }) => textContent)).toEqual(['/cart', '/checkout', '/']);
    expect(steps.map((step) => step.getAttribute('data-marked'))).toEqual([null, 'true', null]);
    expect(screen.getAllByRole('listitem')[1]).toHaveTextContent('JS error');
  });

  it('draws a dash for a session without pages', () => {
    renderTrail([]);

    expect(screen.queryByTestId('digitalExperienceSessionJourney')).not.toBeInTheDocument();
  });
});
