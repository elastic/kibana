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
import { NeedsOwnerNudge, countGithubServicesNeedingOwner } from './needs_owner_nudge';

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

describe('NeedsOwnerNudge', () => {
  it('is one line with a sparkles action that asks the agent for owners', () => {
    const onAsk = jest.fn();
    render(
      <I18nProvider>
        <NeedsOwnerNudge count={12} onAsk={onAsk} />
      </I18nProvider>
    );

    expect(screen.getByTestId('nightshiftNeedsOwnerNudge')).toHaveTextContent(
      '12 services found from GitHub need an owner.Help me find owners'
    );
    fireEvent.click(screen.getByTestId('nightshiftNeedsOwnerAsk'));
    expect(onAsk).toHaveBeenCalledTimes(1);
  });

  it('shows nothing when no service needs an owner', () => {
    render(
      <I18nProvider>
        <NeedsOwnerNudge count={0} onAsk={jest.fn()} />
      </I18nProvider>
    );
    expect(screen.queryByTestId('nightshiftNeedsOwnerNudge')).not.toBeInTheDocument();
  });

  it('opens the agent with the exact text', () => {
    expect(askOwnersFromGithub()).toBe('Help me find owners for the services we found in GitHub');
  });
});
