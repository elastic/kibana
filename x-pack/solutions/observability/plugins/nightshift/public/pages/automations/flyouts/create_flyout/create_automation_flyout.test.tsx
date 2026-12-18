/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { NIGHTSHIFT_EBT_ACTIONS } from '../../../../common/ebt_constants';
import { CreateAutomationFlyout } from './create_automation_flyout';
import {
  createAutomationFormValues,
  createTriggerFormValues,
} from '../form/automation_form_values';
import { useCreateAutomation } from '../../../../data/automations/use_automations';

jest.mock('../../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { application: { getUrlForApp: () => '' } } }),
}));

jest.mock('../../connections/connect_slack_channel_button', () => ({
  ConnectSlackChannelButton: () => null,
}));
jest.mock('../../connections/automation_requirements', () => ({
  AutomationRequirements: () => null,
}));
jest.mock('../../connections/use_automation_connections', () => ({
  useAutomationConnections: () => ({ slack: { id: 'slack', status: 'connected' } }),
}));
jest.mock('../../../../data/automations/use_automations', () => ({
  useCreateAutomation: jest.fn(),
}));
jest.mock('../../hooks/use_global_limit', () => ({
  useGlobalLimit: () => ({ isReached: false }),
}));
const mockUseRuleCatalog = jest.fn();
jest.mock('../../../../data/rules/use_rule_catalog', () => ({
  useRuleCatalog: () => mockUseRuleCatalog(),
}));
jest.mock('../../../../data/relay_apps/use_relay_app_bindings', () => ({
  ...jest.requireActual('../../../../data/relay_apps/use_relay_app_bindings'),
  useAllRelayAppBindings: () => ({
    bindings: [{ channel: 'C2', displayName: 'oncall', status: 'bound_to_self' }],
    isLoading: false,
    isError: false,
    isComplete: true,
  }),
}));

const mockUseCreateAutomation = useCreateAutomation as jest.Mock;

const onClose = jest.fn();
const onCreated = jest.fn();

const renderFlyout = (props: Partial<React.ComponentProps<typeof CreateAutomationFlyout>> = {}) =>
  render(
    <I18nProvider>
      <CreateAutomationFlyout onClose={onClose} onCreated={onCreated} {...props} />
    </I18nProvider>
  );

const addTag = (tag: string) => {
  const tagInput = within(screen.getByTestId('automationTagInput')).getByRole('combobox');
  fireEvent.change(tagInput, { target: { value: tag } });
  fireEvent.keyDown(tagInput, { key: 'Enter' });
};

const addTrigger = async (label: string) => {
  fireEvent.click(screen.getByTestId('automationAddTrigger'));
  fireEvent.click(await screen.findByText(label));
};

const changeTrigger = async (label: string) => {
  fireEvent.click(screen.getByTestId('automationChangeTrigger'));
  fireEvent.click(await screen.findByText(label));
};

const rename = (name: string) => {
  fireEvent.change(screen.getByTestId('automationName'), { target: { value: name } });
};

describe('CreateAutomationFlyout', () => {
  const mutate = jest.fn();

  beforeEach(() => {
    mockUseRuleCatalog.mockReturnValue({ data: [], isComplete: true });
    mutate.mockClear();
    onClose.mockClear();
    mockUseCreateAutomation.mockReturnValue({ mutate, isLoading: false });
  });

  it('requires a trigger before saving', async () => {
    renderFlyout();

    expect(screen.getByTestId('submitAutomation')).toBeDisabled();
    await addTrigger('Alert triggered');
    expect(screen.getByTestId('submitAutomation')).toBeEnabled();
  });

  it('asks for a name instead of saving an untitled automation', async () => {
    renderFlyout();
    await addTrigger('Alert triggered');

    fireEvent.click(screen.getByTestId('submitAutomation'));

    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByTestId('automationName')).toBeInvalid();
  });

  it('keeps an incompatible severity visible and blocks saving after switching to a universal rule', async () => {
    mockUseRuleCatalog.mockReturnValue({
      data: [
        { name: 'Classic CPU', tags: [], family: 'classic' },
        { name: 'Universal CPU', tags: [], family: 'universal' },
      ],
      isComplete: true,
    });
    renderFlyout();
    rename('CPU triage');
    await addTrigger('Alert triggered');
    const rulePicker = screen.getByTestId('automationRulePicker');
    const severityPicker = screen.getByTestId('automationAlertSeverity');
    fireEvent.click(severityPicker);
    fireEvent.click(await screen.findByRole('option', { name: 'Major' }));
    fireEvent.click(severityPicker);
    fireEvent.click(rulePicker);
    fireEvent.click(await screen.findByText('Universal CPU'));
    fireEvent.click(rulePicker);

    expect(severityPicker).toHaveTextContent('Major');
    expect(severityPicker).toBeInvalid();
    expect(screen.getByRole('alert')).toHaveTextContent('Major cannot match');
    expect(screen.getByTestId('submitAutomation')).toBeDisabled();
    expect(screen.getByTestId('submitAndEnableAutomation')).toBeDisabled();
    fireEvent.click(screen.getByTestId('submitAutomation'));
    expect(mutate).not.toHaveBeenCalled();

    fireEvent.click(severityPicker);
    expect(screen.queryByRole('option', { name: 'Warning' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Minor' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('option', { name: 'Major' }));
    expect(screen.queryByRole('option', { name: 'Major' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'High' }));
    fireEvent.click(severityPicker);
    fireEvent.click(screen.getByTestId('submitAutomation'));
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: { rows: [{ kind: 'alert', ruleNames: ['Universal CPU'], severities: ['high'] }] },
      }),
      expect.any(Object)
    );
  });

  it('creates a disabled alert automation with tags, instructions, and daily limit', async () => {
    renderFlyout();
    rename('  Alert triage  ');
    addTag('oncall');
    await addTrigger('Alert triggered');
    fireEvent.change(screen.getByTestId('automationInstructions'), {
      target: { value: 'Find the root cause' },
    });

    fireEvent.click(screen.getByTestId('submitAutomation'));

    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith(
        {
          name: 'Alert triage',
          tags: ['oncall'],
          isEnabled: false,
          trigger: { rows: [{ kind: 'alert' }] },
          execution: { promptTemplate: 'Find the root cause' },
          completions: [],
          runtime: { dailyDispatchLimit: 20 },
        },
        expect.objectContaining({ onSuccess: expect.any(Function) })
      )
    );
    mutate.mock.calls[0][1].onSuccess({ id: 'created-1' });
    expect(onCreated).toHaveBeenCalledWith('created-1');
  });

  it('shows missing scheduled instructions and name on save without disabling the buttons', async () => {
    renderFlyout();
    await addTrigger('Every…');
    const instructions = screen.getByTestId('automationInstructions');
    expect(instructions).toHaveAttribute('maxlength', '5000');
    expect(instructions).toBeValid();
    expect(screen.getByTestId('submitAutomation')).toBeEnabled();
    expect(screen.getByTestId('submitAndEnableAutomation')).toBeEnabled();

    fireEvent.click(screen.getByTestId('submitAutomation'));
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByTestId('automationName')).toBeInvalid();
    expect(screen.getByText('Give this automation a name.')).toBeInTheDocument();
    expect(instructions).toBeInvalid();
    expect(
      screen.getByText(
        'Add instructions describing what this scheduled automation should investigate.'
      )
    ).toBeInTheDocument();

    rename('Checkout health');
    fireEvent.change(instructions, { target: { value: '   ' } });
    expect(screen.getByTestId('submitAndEnableAutomation')).toBeEnabled();
    fireEvent.click(screen.getByTestId('submitAndEnableAutomation'));
    expect(mutate).not.toHaveBeenCalled();
    expect(instructions).toBeInvalid();

    fireEvent.change(instructions, {
      target: { value: 'Review checkout errors over the last hour.' },
    });
    expect(instructions).toBeValid();
    fireEvent.click(screen.getByTestId('submitAndEnableAutomation'));
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Checkout health',
        isEnabled: true,
        execution: { promptTemplate: 'Review checkout errors over the last hour.' },
      }),
      expect.any(Object)
    );
  });

  it('keeps agent instructions outside the trigger when changing or removing it', async () => {
    renderFlyout();
    await addTrigger('Alert triggered');
    const instructions = screen.getByRole('textbox', { name: 'Agent instructions' });
    expect(instructions).toAppearBefore(screen.getByTestId('automationAdvancedSettings'));
    fireEvent.change(instructions, { target: { value: 'Focus on checkout' } });

    await changeTrigger('Every…');
    expect(screen.getByRole('textbox', { name: 'Agent instructions' })).toHaveValue(
      'Focus on checkout'
    );
    expect(screen.getByRole('textbox', { name: 'Agent instructions' })).toBeRequired();

    fireEvent.click(screen.getByTestId('automationRemoveTrigger'));
    expect(screen.queryByTestId('automationInstructions')).not.toBeInTheDocument();
    await addTrigger('Alert triggered');
    expect(screen.getByRole('textbox', { name: 'Agent instructions' })).toHaveValue(
      'Focus on checkout'
    );
  });

  it('waits until instructions are blurred to show required errors after changing triggers', async () => {
    renderFlyout();
    await addTrigger('Alert triggered');
    fireEvent.blur(screen.getByRole('textbox', { name: 'Agent instructions' }));
    await changeTrigger('Every…');

    const instructions = screen.getByRole('textbox', { name: 'Agent instructions' });
    expect(instructions).toBeValid();
    fireEvent.blur(instructions);
    expect(instructions).toBeInvalid();

    await changeTrigger('Alert triggered');
    expect(screen.getByRole('textbox', { name: 'Agent instructions' })).toBeValid();
    await changeTrigger('Every…');
    expect(screen.getByRole('textbox', { name: 'Agent instructions' })).toBeValid();
  });

  it('requires the daily trigger limit to be between 1 and 50', async () => {
    renderFlyout();
    await addTrigger('Alert triggered');
    const submitButton = screen.getByTestId('submitAutomation');
    const dailyLimit = screen.getByTestId('automationDailyLimit');

    for (const value of ['', '0', '51', '1.5']) {
      fireEvent.change(dailyLimit, { target: { value } });
      expect(submitButton).toBeDisabled();
    }

    fireEvent.change(dailyLimit, { target: { value: '50' } });
    expect(submitButton).toBeEnabled();
  });

  it('allows an unlimited daily trigger limit', async () => {
    renderFlyout();
    await addTrigger('Alert triggered');
    fireEvent.click(screen.getByTestId('automationDailyLimitUnlimited'));
    expect(screen.getByTestId('submitAutomation')).toBeEnabled();
    fireEvent.click(screen.getByTestId('automationDailyLimitUnlimited'));
    expect(screen.getByTestId('submitAutomation')).toBeEnabled();
  });

  it('requires a Slack channel when posting to Slack', async () => {
    renderFlyout();
    await addTrigger('Alert triggered');
    fireEvent.click(screen.getByTestId('automationAddAction'));
    fireEvent.click(await screen.findByTestId('automationAddSlackAction'));

    expect(screen.getByTestId('submitAutomation')).toBeDisabled();
    const channelInput = within(screen.getByTestId('automationSlackChannelDestination')).getByRole(
      'combobox'
    );
    fireEvent.change(channelInput, { target: { value: 'oncall' } });
    fireEvent.click(await screen.findByRole('option', { name: '#oncall' }));
    expect(screen.getByTestId('submitAutomation')).toBeEnabled();
  });

  it('saves a template draft without edits and closes it without confirmation', () => {
    const trigger = createTriggerFormValues('alert');
    renderFlyout({
      initialValues: {
        ...createAutomationFormValues(),
        name: 'Daily digest',
        trigger,
        instructions: 'Summarize alerts',
      },
      template: { title: 'Digest', requirements: [] },
    });

    expect(screen.getByText('Start from template: Digest')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('submitAndEnableAutomation'));
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Daily digest',
        isEnabled: true,
        execution: { promptTemplate: 'Summarize alerts' },
      }),
      expect.anything()
    );

    fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));
    expect(onClose).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('automationStartFromScratch'));
    expect(screen.queryByText('Start from template: Digest')).not.toBeInTheDocument();
    expect(screen.getByTestId('submitAutomation')).toBeDisabled();
  });

  it('closes a pristine form without confirmation', () => {
    renderFlyout();

    fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

    expect(onClose).toHaveBeenCalled();
  });

  it('confirms before discarding unsaved changes', () => {
    renderFlyout();
    rename('Alert triage');

    fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        'Alert triage has not been saved. If you leave now, this draft will be discarded.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('Keep editing').closest('button')).toHaveAttribute(
      'data-ebt-action',
      NIGHTSHIFT_EBT_ACTIONS.KEEP_EDITING_AUTOMATION_DRAFT
    );
    expect(screen.getByText('Discard').closest('button')).toHaveAttribute(
      'data-ebt-action',
      NIGHTSHIFT_EBT_ACTIONS.DISCARD_AUTOMATION_DRAFT
    );
    fireEvent.click(screen.getByText('Keep editing'));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));
    fireEvent.click(screen.getByText('Discard'));
    expect(onClose).toHaveBeenCalled();
  });

  it('enables the automation with Save and enable', async () => {
    renderFlyout();
    rename('Alert triage');
    await addTrigger('Alert triggered');

    fireEvent.click(screen.getByTestId('submitAndEnableAutomation'));

    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({ isEnabled: true }),
      expect.anything()
    );
  });
});
