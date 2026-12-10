/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { OwnershipTeam } from '@kbn/nightshift-investigations-plugin/common';
import { useOwnershipTeams } from '../../data/ownership/use_ownership_api';
import { HELP_TEXT, PLACEHOLDERS, TeamFormFlyout, fieldError } from './team_form';

// The option actions have their own tests; they need the ownership API these tests replace.
jest.mock('./option_actions', () => ({ OptionActions: () => null }));
jest.mock('../../data/ownership/use_ownership_api');
const mockAsk = jest.fn();
let mockAskAvailable = false;
jest.mock('../knowledge/wiki/use_ask_nightshift', () => ({
  useAskNightshiftMessage: () => (mockAskAvailable ? mockAsk : undefined),
}));

const team = (slug: string, name: string): OwnershipTeam => ({
  slug,
  name,
  status: 'accepted',
  aliases: [],
  history: [],
  services: [],
});

const renderForm = (editing?: OwnershipTeam, onSave = jest.fn().mockResolvedValue({})) => {
  render(
    <EuiProvider>
      <I18nProvider>
        <TeamFormFlyout team={editing} onSave={onSave} onClose={jest.fn()} />
      </I18nProvider>
    </EuiProvider>
  );
  return onSave;
};

beforeEach(() => {
  (useOwnershipTeams as jest.Mock).mockReturnValue({
    data: {
      teams: [
        team('checkout', 'Checkout'),
        team('platform-sre', 'Platform SRE'),
        team('ops', 'Ops'),
      ],
    },
  });
});

describe('TeamFormFlyout: placeholders and help', () => {
  it('each field has an example and one line saying what it is for', () => {
    renderForm();
    for (const field of ['name', 'slack_channel', 'pagerduty', 'email'] as const) {
      expect(screen.getByTestId(`nightshiftTeamForm-${field}`)).toHaveAttribute(
        'placeholder',
        PLACEHOLDERS[field]
      );
      expect(screen.getByText(HELP_TEXT[field])).toBeInTheDocument();
    }
    expect(screen.getByText(HELP_TEXT.fallback_team)).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftTeamForm-slack_channel')).toHaveAttribute(
      'placeholder',
      '#checkout-oncall'
    );
    expect(
      screen.getByText("Another team to use when this team can't be reached. Pick from your teams.")
    ).toBeInTheDocument();
  });
});

describe('fieldError', () => {
  it('accepts empty fields and good values', () => {
    for (const field of ['slack_channel', 'email', 'pagerduty'] as const) {
      expect(fieldError(field, '')).toBeUndefined();
    }
    expect(fieldError('slack_channel', '#checkout-oncall')).toBeUndefined();
    expect(fieldError('email', 'checkout-team@your-company.com')).toBeUndefined();
    expect(fieldError('pagerduty', 'Checkout Primary')).toBeUndefined();
    expect(fieldError('pagerduty', 'https://acme.pagerduty.com/teams/PABC123')).toBeUndefined();
  });

  it('says what is wrong with a bad value', () => {
    expect(fieldError('slack_channel', 'checkout-oncall')).toBe('Channels start with #.');
    expect(fieldError('email', 'checkout')).toBe('Enter an address like team@your-company.com.');
    expect(fieldError('pagerduty', 'https://not a url')).toMatch(/^Enter a full web address/);
  });
});

describe('TeamFormFlyout: checks', () => {
  it('shows the Slack message, offers to add #, and only then allows Save', () => {
    const onSave = renderForm();
    fireEvent.change(screen.getByTestId('nightshiftTeamForm-name'), {
      target: { value: 'Payments' },
    });
    fireEvent.change(screen.getByTestId('nightshiftTeamForm-slack_channel'), {
      target: { value: 'payments-oncall' },
    });
    expect(screen.getByText('Channels start with #.')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftTeamFormSave')).toBeDisabled();
    fireEvent.click(screen.getByTestId('nightshiftTeamFormAddHash'));
    expect(screen.getByTestId('nightshiftTeamForm-slack_channel')).toHaveValue('#payments-oncall');
    expect(screen.queryByText('Channels start with #.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftTeamFormSave'));
    expect(onSave).toHaveBeenCalledWith({ name: 'Payments', slack_channel: '#payments-oncall' });
  });

  it('shows the email and PagerDuty messages', () => {
    renderForm();
    fireEvent.change(screen.getByTestId('nightshiftTeamForm-email'), {
      target: { value: 'not-an-address' },
    });
    fireEvent.change(screen.getByTestId('nightshiftTeamForm-pagerduty'), {
      target: { value: 'http://' },
    });
    expect(screen.getByText('Enter an address like team@your-company.com.')).toBeInTheDocument();
    expect(screen.getByText(/^Enter a full web address/)).toBeInTheDocument();
  });
});

describe('TeamFormFlyout: Aliases', () => {
  it('adds an alias as a pill on Enter and saves the list', () => {
    const onSave = renderForm(team('checkout', 'Checkout'));
    const input = within(screen.getByTestId('nightshiftTeamForm-aliases')).getByTestId(
      'comboBoxSearchInput'
    );
    fireEvent.change(input, { target: { value: 'team-checkout' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    fireEvent.click(screen.getByTestId('nightshiftTeamFormSave'));
    expect(onSave).toHaveBeenCalledWith({ aliases: ['team-checkout'] });
  });
});

describe('TeamFormFlyout: Fallback', () => {
  it('lists the other teams, not the team itself, and saves the one picked', () => {
    const onSave = renderForm(team('checkout', 'Checkout'));
    const combo = screen.getByTestId('nightshiftTeamForm-fallback_team');
    fireEvent.click(within(combo).getByTestId('comboBoxToggleListButton'));
    const options = screen.getAllByRole('option').map((option) => option.textContent);
    // Each option carries its state mark and, muted, its service count.
    expect(options.map((text) => text?.replace(/\d+ services?$/, '').trim())).toEqual([
      'Ops',
      'Platform SRE',
    ]);
    fireEvent.click(screen.getAllByRole('option')[1]);
    fireEvent.click(screen.getByTestId('nightshiftTeamFormSave'));
    expect(onSave).toHaveBeenCalledWith({ fallback_team: 'platform-sre' });
  });
});

describe('TeamFormFlyout: Help me onboard', () => {
  afterEach(() => {
    mockAskAvailable = false;
    mockAsk.mockClear();
  });

  it('asks the agent to onboard the typed team, sent at once, and closes the form', () => {
    mockAskAvailable = true;
    const onClose = jest.fn();
    render(
      <EuiProvider>
        <I18nProvider>
          <TeamFormFlyout onSave={jest.fn()} onClose={onClose} />
        </I18nProvider>
      </EuiProvider>
    );
    fireEvent.change(screen.getByTestId('nightshiftTeamForm-name'), {
      target: { value: 'Payments' },
    });
    fireEvent.click(screen.getByTestId('nightshiftTeamFormHelp'));
    fireEvent.click(screen.getByTestId('nightshiftAgentAction-talk'));
    expect(onClose).toHaveBeenCalled();
    expect(mockAsk).toHaveBeenCalledWith('Help me onboard Payments');
  });

  it('is not offered when editing a team', () => {
    mockAskAvailable = true;
    renderForm(team('checkout', 'Checkout'));
    expect(screen.queryByTestId('nightshiftTeamFormHelp')).not.toBeInTheDocument();
  });
});
