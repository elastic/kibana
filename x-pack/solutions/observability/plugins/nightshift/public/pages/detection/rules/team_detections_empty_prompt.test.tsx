/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { TeamDetectionsEmptyPrompt } from './team_detections_empty_prompt';

let mockAsk: jest.Mock | undefined;

jest.mock('../../../data/ownership/use_ownership_api', () => ({
  useOwnershipTeams: () => ({ data: { teams: [{ slug: 'checkout', name: 'Checkout' }] } }),
}));
jest.mock('../../knowledge/wiki/use_ask_nightshift', () => ({
  useAskNightshiftMessage: () => mockAsk,
}));

const renderPrompt = (onAdd = jest.fn()) => {
  render(
    <I18nProvider>
      <EuiProvider>
        <TeamDetectionsEmptyPrompt teamSlug="checkout" onAdd={onAdd} />
      </EuiProvider>
    </I18nProvider>
  );
  return onAdd;
};

describe('TeamDetectionsEmptyPrompt', () => {
  beforeEach(() => {
    mockAsk = jest.fn();
  });

  it('says the team has no detections', () => {
    renderPrompt();
    expect(screen.getByText("You don't appear to have any detections set up")).toBeInTheDocument();
  });

  it('opens the way to add a detection', () => {
    const onAdd = renderPrompt();
    fireEvent.click(screen.getByText('Click to add some'));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it('asks the agent with a short prompt naming the team', () => {
    renderPrompt();
    fireEvent.click(screen.getByText('Help me set some up'));
    fireEvent.click(screen.getByTestId('nightshiftAgentAction-talk'));
    expect(mockAsk).toHaveBeenCalledWith('Help me set up detections for the Checkout team');
  });

  it('keeps the button without an agent, with Talk disabled', () => {
    mockAsk = undefined;
    renderPrompt();
    fireEvent.click(screen.getByText('Help me set some up'));
    expect(screen.getByTestId('nightshiftAgentAction-talk')).toBeDisabled();
  });
});
