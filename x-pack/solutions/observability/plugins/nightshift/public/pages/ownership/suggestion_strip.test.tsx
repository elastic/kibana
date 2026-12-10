/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { askOwnersFromGithub } from './ask_missing';
import { SuggestionStrip, countGithubServicesNeedingOwner } from './suggestion_strip';

const renderStrip = (props: React.ComponentProps<typeof SuggestionStrip>) =>
  render(
    <I18nProvider>
      <SuggestionStrip {...props} />
    </I18nProvider>
  );

describe('countGithubServicesNeedingOwner', () => {
  it('counts suggested services from GitHub that have no owner', () => {
    expect(
      countGithubServicesNeedingOwner([
        { owner: undefined, state: 'suggested', sources: ['GitHub'] },
        { owner: undefined, state: 'suggested', sources: ['github', 'PagerDuty'] },
        { owner: undefined, state: 'suggested', sources: ['PagerDuty'] },
        { owner: undefined, state: 'confirmed', sources: ['GitHub'] },
        {
          owner: { team: 'a', name: 'A', status: 'suggested' },
          state: 'suggested',
          sources: ['GitHub'],
        },
      ])
    ).toBe(2);
  });
});

describe('SuggestionStrip', () => {
  it('is one row that never wraps, with the full text in a title', () => {
    renderStrip({ suggestionCount: 3, ownerCount: 0, onReview: jest.fn() });
    const text = screen.getByTestId('nightshiftSuggestionStripText');
    expect(text).toHaveTextContent('3 suggestions to review');
    expect(text).toHaveAttribute('title', '3 suggestions to review');
    expect(text).toHaveStyle({ whiteSpace: 'nowrap', textOverflow: 'ellipsis' });
    expect(screen.getAllByTestId('nightshiftSuggestionStrip')).toHaveLength(1);
  });

  it('Review calls onReview', () => {
    const onReview = jest.fn();
    renderStrip({ suggestionCount: 1, ownerCount: 0, onReview });
    expect(screen.getByTestId('nightshiftSuggestionStripText')).toHaveTextContent(
      '1 suggestion to review'
    );
    fireEvent.click(screen.getByTestId('nightshiftSuggestionStripReview'));
    expect(onReview).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('nightshiftSuggestionStripFindOwners')).not.toBeInTheDocument();
  });

  it('with only owners needed, shows Find owners', () => {
    const onTalk = jest.fn();
    renderStrip({
      suggestionCount: 0,
      ownerCount: 12,
      findOwners: { onTalk, onCopy: jest.fn() },
    });
    expect(screen.getByTestId('nightshiftSuggestionStripText')).toHaveTextContent(
      '12 services found from GitHub need an owner'
    );
    fireEvent.click(screen.getByTestId('nightshiftSuggestionStripFindOwners'));
    fireEvent.click(screen.getByTestId('nightshiftAgentAction-talk'));
    expect(onTalk).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('nightshiftSuggestionStripReview')).not.toBeInTheDocument();
  });

  it('merges both into one strip with both actions', () => {
    renderStrip({
      suggestionCount: 12,
      ownerCount: 5,
      onReview: jest.fn(),
      findOwners: { onCopy: jest.fn() },
    });
    expect(screen.getAllByTestId('nightshiftSuggestionStrip')).toHaveLength(1);
    expect(screen.getByTestId('nightshiftSuggestionStripText')).toHaveTextContent(
      '12 suggestions to review, 5 from GitHub without an owner'
    );
    expect(screen.getByTestId('nightshiftSuggestionStripReview')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftSuggestionStripFindOwners')).toBeInTheDocument();
  });

  it('shows nothing when there is nothing to do', () => {
    renderStrip({ suggestionCount: 4, ownerCount: 0 });
    expect(screen.queryByTestId('nightshiftSuggestionStrip')).not.toBeInTheDocument();
  });

  it('opens the agent with the exact text', () => {
    expect(askOwnersFromGithub()).toBe('Help me find owners for the services we found in GitHub');
  });
});
