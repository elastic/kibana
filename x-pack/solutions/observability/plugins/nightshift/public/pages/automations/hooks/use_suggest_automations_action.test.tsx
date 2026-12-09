/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useSuggestAutomationsAction } from './use_suggest_automations_action';

const mockAsk = jest.fn();
let mockHasAgent = true;
jest.mock('../../knowledge/wiki/use_ask_nightshift', () => ({
  useAskNightshiftMessage: () => (mockHasAgent ? mockAsk : undefined),
}));
jest.mock('../../../data/ownership/use_ownership_api', () => ({
  useOwnershipTeams: () => ({
    data: {
      teams: [
        { slug: 'payments', name: 'Payments' },
        { slug: 'search', name: 'Search' },
      ],
    },
  }),
}));

const render = (url: string, canManage = true) =>
  renderHook(() => useSuggestAutomationsAction(canManage), {
    wrapper: ({ children }: { children?: React.ReactNode }) => (
      <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>
    ),
  }).result.current;

describe('useSuggestAutomationsAction', () => {
  beforeEach(() => {
    mockHasAgent = true;
    mockAsk.mockClear();
  });

  it('is a sparkles action with a stable test subject', () => {
    expect(render('/automations')).toMatchObject({
      label: 'Suggest automations',
      iconType: 'sparkles',
      testId: 'nightshiftAutomationsSuggest',
    });
  });

  it('asks about the user teams and services when no team is selected', () => {
    render('/automations')?.onClick();

    expect(mockAsk).toHaveBeenCalledTimes(1);
    expect(mockAsk).toHaveBeenCalledWith(
      'Suggest automations for my teams.'
    );
  });

  it('ignores the No team choice', () => {
    render('/automations?team=none')?.onClick();

    expect(mockAsk.mock.calls[0][0]).toMatch(/^Suggest automations for my teams/);
  });

  it('asks about the one selected team', () => {
    render('/automations?team=search')?.onClick();

    expect(mockAsk).toHaveBeenCalledTimes(1);
    expect(mockAsk).toHaveBeenCalledWith(
      'Help the Search team set up automations.'
    );
  });

  it('mentions every selected team', () => {
    render('/automations?team=payments&team=search')?.onClick();

    expect(mockAsk).toHaveBeenCalledTimes(1);
    expect(mockAsk).toHaveBeenCalledWith(
      'Help these teams set up automations: Payments, Search.'
    );
  });

  it('is hidden without an agent', () => {
    mockHasAgent = false;

    expect(render('/automations')).toBeUndefined();
  });

  it('is hidden without manage permission', () => {
    expect(render('/automations', false)).toBeUndefined();
  });
});
