/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { SlackChannelRule } from '@kbn/elastic-apps-common';
import { ChannelRulesSection } from './channel_rules_section';

const mockUseChannelRules = jest.fn();
const mockSave = jest.fn();
jest.mock('../../../../data/relay_apps/use_channel_rules', () => ({
  useChannelRules: () => mockUseChannelRules(),
  useSaveChannelRules: () => ({ save: mockSave, isLoading: false }),
}));

const refetch = jest.fn();
const existing: SlackChannelRule[] = [
  { pattern: 'inc-*', autojoin: true },
  { pattern: 'ops-*', autojoin: false },
];

const withRules = (overrides: Record<string, unknown> = {}) =>
  mockUseChannelRules.mockReturnValue({
    rules: existing,
    revision: 'r1',
    canAutojoin: true,
    isUnsupported: false,
    isLoading: false,
    isError: false,
    refetch,
    ...overrides,
  });

const setup = (canEdit = true) =>
  render(
    <I18nProvider>
      <ChannelRulesSection canEdit={canEdit} />
    </I18nProvider>
  );

const typePrefix = (value: string) =>
  fireEvent.change(screen.getByTestId('nightshiftSlackChannelRulePrefixInput'), {
    target: { value },
  });

describe('ChannelRulesSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSave.mockResolvedValue('saved');
    withRules();
  });

  it.each([
    ['loading', { isLoading: true }],
    ['a Relay without channel rules', { isUnsupported: true }],
  ])('renders nothing for %s', (_, overrides) => {
    withRules(overrides);
    setup();

    expect(screen.queryByTestId('nightshiftSlackChannelRulesSection')).not.toBeInTheDocument();
  });

  it('lists the rules and explains that matches are not exclusive and joining never connects', () => {
    setup();

    expect(screen.getByTestId('nightshiftSlackChannelRulesTable')).toHaveTextContent('inc-*');
    expect(screen.getByTestId('nightshiftSlackChannelRulesTable')).toHaveTextContent('ops-*');
    const explanation = screen.getByTestId('nightshiftSlackChannelRulesExplanation');
    expect(explanation).toHaveTextContent('aren’t exclusive');
    expect(explanation).toHaveTextContent('Joining a channel doesn’t connect it');
  });

  it('adds a normalized rule after the existing ones with the loaded revision', async () => {
    setup();

    fireEvent.click(screen.getByTestId('nightshiftSlackChannelRulesAddButton'));
    typePrefix(' #Team-* ');
    fireEvent.click(screen.getByTestId('nightshiftSlackChannelRuleAutojoinCheckbox'));
    fireEvent.click(screen.getByTestId('nightshiftSlackChannelRuleSaveButton'));

    await waitFor(() =>
      expect(mockSave).toHaveBeenCalledWith({
        rules: [...existing, { pattern: 'team-*', autojoin: true }],
        revision: 'r1',
      })
    );
    await waitFor(() =>
      expect(screen.queryByTestId('nightshiftSlackChannelRuleModal')).not.toBeInTheDocument()
    );
  });

  it('replaces only the edited rule', async () => {
    setup();

    fireEvent.click(screen.getAllByTestId('nightshiftSlackChannelRuleEditButton')[1]);
    typePrefix('support-');
    fireEvent.click(screen.getByTestId('nightshiftSlackChannelRuleSaveButton'));

    await waitFor(() =>
      expect(mockSave).toHaveBeenCalledWith({
        rules: [existing[0], { pattern: 'support-*', autojoin: false }],
        revision: 'r1',
      })
    );
  });

  it('removes a rule after confirmation', async () => {
    setup();

    fireEvent.click(screen.getAllByTestId('nightshiftSlackChannelRuleRemoveButton')[0]);
    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

    await waitFor(() =>
      expect(mockSave).toHaveBeenCalledWith({ rules: [existing[1]], revision: 'r1' })
    );
  });

  it('shows the reloaded rules with a warning and closes the dialog on a stale revision', async () => {
    mockSave.mockResolvedValue('stale');
    setup();

    fireEvent.click(screen.getByTestId('nightshiftSlackChannelRulesAddButton'));
    typePrefix('team-');
    fireEvent.click(screen.getByTestId('nightshiftSlackChannelRuleSaveButton'));

    expect(await screen.findByTestId('nightshiftSlackChannelRulesStale')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftSlackChannelRuleModal')).not.toBeInTheDocument();
  });

  it('keeps the dialog open when the save fails', async () => {
    mockSave.mockResolvedValue('failed');
    setup();

    fireEvent.click(screen.getByTestId('nightshiftSlackChannelRulesAddButton'));
    typePrefix('team-');
    fireEvent.click(screen.getByTestId('nightshiftSlackChannelRuleSaveButton'));

    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    expect(screen.getByTestId('nightshiftSlackChannelRuleModal')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftSlackChannelRulesStale')).not.toBeInTheDocument();
  });

  it.each([
    ['a duplicate prefix', 'inc-'],
    ['a bare wildcard', '*'],
    ['an invalid character', 'a b'],
    ['an empty prefix', ''],
  ])('does not save %s', (_, value) => {
    setup();

    fireEvent.click(screen.getByTestId('nightshiftSlackChannelRulesAddButton'));
    typePrefix(value);

    expect(screen.getByTestId('nightshiftSlackChannelRuleSaveButton')).toBeDisabled();
  });

  it('allows keeping an edited rule’s own prefix', () => {
    setup();

    fireEvent.click(screen.getAllByTestId('nightshiftSlackChannelRuleEditButton')[0]);

    expect(screen.getByTestId('nightshiftSlackChannelRuleSaveButton')).toBeEnabled();
  });

  it('keeps autojoin off and explains why when the workspace does not permit it', () => {
    withRules({ canAutojoin: false });
    setup();

    fireEvent.click(screen.getByTestId('nightshiftSlackChannelRulesAddButton'));

    expect(screen.getByTestId('nightshiftSlackChannelRuleAutojoinCheckbox')).toBeDisabled();
    expect(screen.getByTestId('nightshiftSlackChannelRuleAutojoinHelp')).toHaveTextContent(
      'isn’t permitted'
    );
  });

  it('lets an existing autojoin rule be switched off when autojoin is no longer permitted', () => {
    withRules({ canAutojoin: false });
    setup();

    fireEvent.click(screen.getAllByTestId('nightshiftSlackChannelRuleEditButton')[0]);

    expect(screen.getByTestId('nightshiftSlackChannelRuleAutojoinCheckbox')).toBeEnabled();
  });

  it('disables every control without edit privileges', () => {
    setup(false);

    expect(screen.getByTestId('nightshiftSlackChannelRulesAddButton')).toBeDisabled();
    screen
      .getAllByTestId('nightshiftSlackChannelRuleEditButton')
      .forEach((button) => expect(button).toBeDisabled());
    screen
      .getAllByTestId('nightshiftSlackChannelRuleRemoveButton')
      .forEach((button) => expect(button).toBeDisabled());
  });

  it('disables adding at the rule limit', () => {
    withRules({
      rules: Array.from({ length: 20 }, (_, index) => ({
        pattern: `p${index}-*`,
        autojoin: false,
      })),
    });
    setup();

    expect(screen.getByTestId('nightshiftSlackChannelRulesAddButton')).toBeDisabled();
  });

  it('offers a retry when loading fails', () => {
    withRules({ rules: [], revision: '', isError: true });
    setup();

    expect(screen.queryByTestId('nightshiftSlackChannelRulesTable')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftSlackChannelRulesAddButton')).toBeDisabled();
    fireEvent.click(screen.getByTestId('nightshiftSlackChannelRulesRetryButton'));
    expect(refetch).toHaveBeenCalled();
  });
});
