/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { freshness } from '@kbn/nightshift-investigations-plugin/common';
import {
  FieldWithFreshness,
  FreshnessDot,
  freshnessDetail,
  freshnessLabel,
  lastSetText,
} from './freshness';

const now = new Date('2026-12-08T12:00:00.000Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

const observed = (value: string, days: number) => ({
  value,
  source: 'PagerDuty',
  seen_at: daysAgo(days),
});

describe('freshness labels', () => {
  it('says how current each state is', () => {
    const label = (value: string, observation?: ReturnType<typeof observed>) =>
      freshnessLabel(freshness({ value, observation }, now), now);
    expect(label('Checkout Primary', observed('Checkout Primary', 2))).toBe('2 days ago');
    expect(label('Checkout Primary', observed('Checkout Primary', 47))).toBe('47 days');
    expect(label('Checkout Primary', observed('Checkout Primary', 120))).toBe('Out of date');
    expect(label('#checkout-alerts', observed('#checkout-oncall', 1))).toBe('Differs');
    expect(label('Commerce')).toBe('No source has reported this');
  });

  it('the hover names the latest observation, its source, when, and its evidence', () => {
    const result = freshness(
      {
        value: '#checkout-alerts',
        observation: { ...observed('#checkout-oncall', 3), evidence: 'Used in 3 investigations' },
      },
      now
    );
    expect(freshnessDetail(result, now)).toBe(
      'PagerDuty reported "#checkout-oncall" 3 days ago. Used in 3 investigations'
    );
    expect(freshnessDetail(freshness({ value: 'x' }, now), now)).toBe(
      'No source has reported this'
    );
  });
});

describe('lastSetText', () => {
  it('states who set a value, how, and when, and nothing more', () => {
    expect(
      lastSetText(
        { by: 'gitops-sync', via: 'api', source: 'platform-repo@a1b2c3', at: daysAgo(2) },
        now
      )
    ).toBe('Set via API by gitops-sync (platform-repo@a1b2c3), 2 days ago');
    expect(lastSetText({ by: 'Ana', via: 'ui', at: daysAgo(21) }, now)).toBe(
      'Set in the UI by Ana, 21 days ago'
    );
  });
});

describe('FieldWithFreshness', () => {
  it('shows the value, its freshness with the observation on hover, and no last-set line', async () => {
    render(
      <EuiProvider>
        <FieldWithFreshness
          label="Slack"
          value="#checkout-alerts"
          now={now}
          meta={{
            observation: observed('#checkout-oncall', 1),
            last_set: { by: 'gitops-sync', via: 'api', at: daysAgo(2) },
          }}
          testSubject="slack"
        />
      </EuiProvider>
    );

    expect(screen.getByTestId('slack')).toHaveTextContent('#checkout-alerts');
    expect(screen.getByTestId('slackDot')).toHaveAttribute('data-freshness', 'differs');
    // Who set it is in Evidence, not under the value.
    expect(screen.queryByTestId('nightshiftLastSetLine')).not.toBeInTheDocument();
    fireEvent.mouseOver(screen.getByTestId('slackDot'));
    await waitFor(() =>
      expect(screen.getByRole('tooltip')).toHaveTextContent(
        'PagerDuty reported "#checkout-oncall" 1 day ago'
      )
    );
  });

  it('says Not set and shows no dot for an empty field nobody reported', () => {
    render(
      <EuiProvider>
        <FieldWithFreshness label="Email" testSubject="email" />
      </EuiProvider>
    );
    expect(screen.getByTestId('email')).toHaveTextContent('Not set');
    expect(screen.queryByTestId('emailDot')).not.toBeInTheDocument();
  });
});

describe('FreshnessDot with no value', () => {
  it('shows nothing for a field with no value', () => {
    const { container } = render(<FreshnessDot value={undefined} />);
    expect(container).toBeEmptyDOMElement();
    const empty = render(<FreshnessDot value="" meta={{ observation: undefined }} />);
    expect(empty.container).toBeEmptyDOMElement();
  });
});
