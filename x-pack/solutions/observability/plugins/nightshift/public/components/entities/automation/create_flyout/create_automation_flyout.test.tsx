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

jest.mock('../../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { application: { getUrlForApp: () => '' } } }),
}));

jest.mock('../../../../data/run_quotas/use_global_limit', () => ({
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

const onClose = jest.fn();
const onSave = jest.fn();

const renderFlyout = () =>
  render(
    <I18nProvider>
      <CreateAutomationFlyout onClose={onClose} onSave={onSave} />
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

const rename = (name: string) => {
  fireEvent.change(screen.getByTestId('automationName'), { target: { value: name } });
};

describe('CreateAutomationFlyout', () => {
  beforeEach(() => {
    mockUseRuleCatalog.mockReturnValue({ data: [], isComplete: true });
    onSave.mockClear();
    onClose.mockClear();
  });

  it('returns the edited significant-event configuration with no activation action during detection setup', () => {
    render(
      <I18nProvider>
        <CreateAutomationFlyout
          detectionSetup
          onClose={onClose}
          onSave={onSave}
          initialConfiguration={{
            name: 'Investigate significant events',
            trigger: { rows: [{ kind: 'significant_event', severities: ['critical', 'high'] }] },
            runtime: { dailyDispatchLimit: 4 },
            completions: [],
            execution: {},
          }}
        />
      </I18nProvider>
    );
    expect(screen.queryByTestId('submitAndEnableAutomation')).not.toBeInTheDocument();
    expect(screen.queryByTestId('automationAddTrigger')).not.toBeInTheDocument();
    rename('Investigate high-severity events');
    fireEvent.click(screen.getByTestId('submitAutomation'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Investigate high-severity events',
        trigger: { rows: [{ kind: 'significant_event', severities: ['critical', 'high'] }] },
        runtime: expect.objectContaining({ dailyDispatchLimit: 4 }),
      })
    );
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

    expect(onSave).not.toHaveBeenCalled();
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
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.click(severityPicker);
    expect(screen.queryByRole('option', { name: 'Warning' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Minor' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('option', { name: 'Major' }));
    expect(screen.queryByRole('option', { name: 'Major' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'High' }));
    fireEvent.click(severityPicker);
    fireEvent.click(screen.getByTestId('submitAutomation'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: {
          rows: [
            {
              kind: 'alert',
              ruleNames: ['Universal CPU'],
              severities: ['high'],
            },
          ],
        },
      })
    );
  });

  it('creates a disabled alert automation filtered to the significant events source', async () => {
    renderFlyout();
    rename('  Alert triage  ');
    addTag('oncall');
    await addTrigger('Alert triggered');
    fireEvent.click(screen.getByTestId('automationAlertSources'));
    fireEvent.click(
      within(screen.getByTestId('automationAlertSourcesInput')).getByRole('combobox')
    );
    fireEvent.click(await screen.findByRole('option', { name: 'Significant events' }));
    fireEvent.change(screen.getByTestId('automationInstructions'), {
      target: { value: 'Find the root cause' },
    });

    fireEvent.click(screen.getByTestId('submitAutomation'));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        name: 'Alert triage',
        tags: ['oncall'],
        isEnabled: false,
        trigger: {
          rows: [
            {
              kind: 'alert',
              alertSources: ['elastic.significant_events'],
              alertSourceMode: 'include',
            },
          ],
        },
        execution: { promptTemplate: 'Find the root cause' },
        completions: [],
        runtime: { dailyDispatchLimit: 20 },
      })
    );
  });

  it('saves and enables the dedicated significant event trigger from the picker', async () => {
    renderFlyout();
    rename('Significant event triage');
    await addTrigger('Significant event raised');

    expect(screen.queryByTestId('automationRulePicker')).not.toBeInTheDocument();
    expect(screen.queryByTestId('automationAlertSources')).not.toBeInTheDocument();
    expect(screen.getByTestId('automationDailyLimit')).toBeInTheDocument();
    const severity = screen.getByRole('button', { name: 'Significant event severity' });
    fireEvent.click(severity);
    expect(screen.queryByRole('option', { name: 'Info' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'High' }));
    fireEvent.click(severity);
    fireEvent.click(screen.getByTestId('submitAndEnableAutomation'));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        isEnabled: true,
        trigger: { rows: [{ kind: 'significant_event', severities: ['high'] }] },
        runtime: { dailyDispatchLimit: 20 },
      })
    );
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
    expect(onSave).not.toHaveBeenCalled();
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
    expect(onSave).not.toHaveBeenCalled();
    expect(instructions).toBeInvalid();

    fireEvent.change(instructions, {
      target: { value: 'Review checkout errors over the last hour.' },
    });
    expect(instructions).toBeValid();
    fireEvent.click(screen.getByTestId('submitAndEnableAutomation'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Checkout health',
        isEnabled: true,
        execution: { promptTemplate: 'Review checkout errors over the last hour.' },
      })
    );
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

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ isEnabled: true }));
  });
});
