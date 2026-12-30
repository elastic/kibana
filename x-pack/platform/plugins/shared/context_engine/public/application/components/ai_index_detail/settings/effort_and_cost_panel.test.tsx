/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { createMockWorkflowsCapabilities } from '@kbn/workflows-ui/mocks';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import type { RunSettingsResponse } from '../../../../../common/http_api/run_settings';
import { MIXED } from '../../../../../common/run_settings_model';
import { EffortAndCostPanel } from './effort_and_cost_panel';
import { normalRunSettings } from './run_settings_fixture';
import { SettingsSaveBarProvider } from './settings_save_bar';

const mockActions = {
  isBusy: false,
  save: jest.fn(),
  dryRun: jest.fn(),
  pause: jest.fn(),
  resume: jest.fn(),
  setSchedule: jest.fn(),
};
jest.mock('../../../hooks/use_run_settings_actions', () => ({
  useRunSettingsActions: () => mockActions,
}));

const mockCanWrite = jest.fn();
jest.mock('../../../hooks/use_can_write_context_engine', () => ({
  useCanWriteContextEngine: () => mockCanWrite(),
}));
const mockCapabilities = jest.fn();
jest.mock('@kbn/workflows-ui', () => ({
  ...jest.requireActual('@kbn/workflows-ui'),
  useWorkflowsCapabilities: () => mockCapabilities(),
}));

const mockSpend = jest.fn();
jest.mock('../../../hooks/use_ai_index_spend', () => ({
  useAiIndexSpend: () => mockSpend(),
}));

const mockFailedRuns = jest.fn();
jest.mock('../../../hooks/use_failed_runs_count', () => ({
  useFailedRunsCount: () => mockFailedRuns(),
}));

const renderPanel = (runSettings: RunSettingsResponse = normalRunSettings()) =>
  render(
    <I18nProvider>
      <EuiProvider>
        <SettingsSaveBarProvider>
          <EffortAndCostPanel aiIndexId="support" runSettings={runSettings} />
        </SettingsSaveBarProvider>
      </EuiProvider>
    </I18nProvider>
  );

const chooseBudget = (tick: number) => {
  fireEvent.change(screen.getByTestId('contextRunSettingsBudgetRange'), {
    target: { value: String(tick) },
  });
};

describe('EffortAndCostPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCanWrite.mockReturnValue(true);
    mockCapabilities.mockReturnValue(createMockWorkflowsCapabilities());
    mockSpend.mockReturnValue({
      spend: { ai_index: { cost_usd: 12.4 } },
      isLoading: false,
      error: undefined,
    });
    mockFailedRuns.mockReturnValue({ count: 0, isIncomplete: false, isCapped: false });
    mockActions.save.mockResolvedValue({ budget: 'heavy' });
    mockActions.dryRun.mockResolvedValue({ overwrites: [] });
    mockActions.pause.mockResolvedValue({});
    mockActions.resume.mockResolvedValue({});
  });

  describe('header', () => {
    it('shows the badge with text, the switch and the stats', () => {
      renderPanel();

      expect(screen.getByRole('heading', { name: 'Effort and cost' })).toBeInTheDocument();
      expect(screen.getByTestId('contextRunSettingsStatusBadge')).toHaveTextContent(
        '6 automations active'
      );
      expect(screen.getByRole('switch', { name: 'Run automations' })).toBeChecked();
      expect(screen.getByTestId('contextRunSettingsStatActive')).toHaveTextContent(
        '5 managed, 1 custom'
      );
      expect(screen.getByTestId('contextRunSettingsStatFailed')).toHaveTextContent('0');
    });

    it('shows each status in words', () => {
      const { unmount } = renderPanel(
        normalRunSettings({
          status: 'paused',
          pause: { paused: true },
          counts: { active_managed: 0, active_custom: 0, paused: 6 },
        })
      );
      expect(screen.getByTestId('contextRunSettingsStatusBadge')).toHaveTextContent(
        'All automations paused'
      );
      unmount();

      const partly = renderPanel(
        normalRunSettings({
          status: 'partly_paused',
          counts: { active_managed: 4, active_custom: 1, paused: 1 },
          paused_automations: [{ workflow_id: 'w', name: 'w', kind: 'transcript_dreaming' }],
        })
      );
      expect(screen.getByTestId('contextRunSettingsStatusBadge')).toHaveTextContent(
        '5 active, 1 paused'
      );
      partly.unmount();

      renderPanel(
        normalRunSettings({
          status: 'no_automations',
          counts: { active_managed: 0, active_custom: 0, paused: 0 },
        })
      );
      expect(screen.getByTestId('contextRunSettingsStatusBadge')).toHaveTextContent(
        'No automations yet'
      );
    });

    it('counts the automations whose latest run failed', () => {
      mockFailedRuns.mockReturnValue({ count: 4, isIncomplete: false, isCapped: false });
      renderPanel();
      expect(screen.getByTestId('contextRunSettingsStatFailed')).toHaveTextContent('4');
    });

    it('shows a count that hit the cap as a lower bound', () => {
      mockFailedRuns.mockReturnValue({ count: 100, isIncomplete: false, isCapped: true });
      renderPanel();
      expect(screen.getByTestId('contextRunSettingsStatFailed')).toHaveTextContent('100+');
    });

    it('shows a lower bound when some of the runs could not be read', () => {
      mockFailedRuns.mockReturnValue({ count: 3, isIncomplete: true, isCapped: false });
      renderPanel();
      expect(screen.getByTestId('contextRunSettingsStatFailed')).toHaveTextContent('3+');
    });

    it('shows a dash, not zero, when the runs could not be read', () => {
      mockFailedRuns.mockReturnValue({ count: 0, isIncomplete: true, isCapped: false });
      renderPanel();
      expect(screen.getByTestId('contextRunSettingsStatFailed')).toHaveTextContent('-');
    });
  });

  describe('Run automations', () => {
    it('pauses at once, without a save', async () => {
      renderPanel();

      await userEvent.click(screen.getByRole('switch', { name: 'Run automations' }));

      expect(mockActions.pause).toHaveBeenCalledTimes(1);
      expect(mockActions.save).not.toHaveBeenCalled();
    });

    it('resumes at once and says the automations will run as the user', async () => {
      renderPanel(
        normalRunSettings({
          status: 'paused',
          pause: { paused: true, paused_by: 'ana' },
          counts: { active_managed: 0, active_custom: 0, paused: 6 },
        })
      );

      expect(screen.getByTestId('contextRunSettingsRunAsYou')).toHaveTextContent(
        'Automations will run as you.'
      );
      expect(screen.getByTestId('contextRunSettingsPausedCallout')).toHaveTextContent(
        'All automations are paused. Changes apply when you resume.'
      );
      await userEvent.click(screen.getByRole('switch', { name: 'Run automations' }));
      expect(mockActions.resume).toHaveBeenCalledTimes(1);
    });

    it('is disabled with an explanation while there is no automation', () => {
      renderPanel(
        normalRunSettings({
          status: 'no_automations',
          counts: { active_managed: 0, active_custom: 0, paused: 0 },
          workflows: [],
        })
      );

      expect(screen.getByRole('switch', { name: 'Run automations' })).toBeDisabled();
      expect(screen.getByTestId('contextRunSettingsNoAutomations')).toBeInTheDocument();
    });

    it('names the automation paused outside the page and resumes all', async () => {
      renderPanel(
        normalRunSettings({
          status: 'partly_paused',
          budget: 'custom',
          based_on: 'normal',
          counts: { active_managed: 4, active_custom: 1, paused: 1 },
          paused_automations: [{ workflow_id: 'w', name: 'w', kind: 'transcript_dreaming' }],
        })
      );

      const callout = screen.getByTestId('contextRunSettingsPartlyPausedCallout');
      expect(callout).toHaveTextContent('1 automation is paused');
      expect(callout).toHaveTextContent('Transcript dreaming was disabled in the Workflows app');
      expect(callout).toHaveTextContent('or through the API, so the budget shows Custom');
      expect(screen.getByTestId('contextRunSettingsStatPaused')).toHaveTextContent(
        'Transcript dreaming'
      );
      await userEvent.click(screen.getByTestId('contextRunSettingsResumeAll'));
      expect(mockActions.resume).toHaveBeenCalledTimes(1);
    });
  });

  describe('budget', () => {
    it('shows the tier card with what it learns and no model or cost multiplier', () => {
      renderPanel();

      expect(screen.getByTestId('contextRunSettingsBudgetBadge')).toHaveTextContent('Normal');
      const card = screen.getByTestId('contextRunSettingsTierCard');
      expect(card).toHaveTextContent('Every 24h');
      expect(card).toHaveTextContent('Relationships');
      expect(card).not.toHaveTextContent(/extraction|model/i);
      expect(card).not.toHaveTextContent(/\d(\.\d)?x/);
      expect(screen.queryByTestId('contextRunSettingsKnobs')).not.toBeInTheDocument();
    });

    it('shows the AI spend with a link, and no projection', () => {
      renderPanel();

      const spend = screen.getByTestId('contextRunSettingsSpend');
      expect(spend).toHaveTextContent('AI spend, month to date: $12.40');
      expect(within(spend).getByText('View AI spend')).toBeInTheDocument();
      expect(screen.queryByText(/projected|forecast|estimate/i)).not.toBeInTheDocument();
    });

    it('queues a tier on the save bar, and saves it with only the budget', async () => {
      renderPanel();

      chooseBudget(2);

      await waitFor(() =>
        expect(screen.getByTestId('contextRunSettingsBudgetBadge')).toHaveTextContent('Heavy')
      );
      expect(screen.getByTestId('contextAiIndexSettingsSaveBarCount')).toHaveTextContent(
        '1 unsaved change'
      );
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));
      await waitFor(() => expect(mockActions.save).toHaveBeenCalledWith({ budget: 'heavy' }));
      await waitFor(() =>
        expect(screen.queryByTestId('contextAiIndexSettingsSaveBar')).not.toBeInTheDocument()
      );
    });

    it('holds the budget and the settings still while a save is under way', async () => {
      let finish: (value: unknown) => void = () => {};
      mockActions.save.mockReturnValue(new Promise((resolve) => (finish = resolve)));
      renderPanel();
      chooseBudget(3);
      await screen.findByTestId('contextRunSettingsKnobs');
      await userEvent.selectOptions(screen.getByTestId('contextRunSettingsLearnEvery'), '6h');

      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() =>
        expect(screen.getByTestId('contextRunSettingsBudgetRange')).toBeDisabled()
      );
      expect(screen.getByTestId('contextRunSettingsLearnEvery')).toBeDisabled();
      expect(screen.getByTestId('contextRunSettingsResetToTier')).toBeDisabled();

      finish({ budget: 'custom' });
      await waitFor(() =>
        expect(screen.queryByTestId('contextAiIndexSettingsSaveBar')).not.toBeInTheDocument()
      );
    });

    it('makes the budget Custom as soon as a setting changes, based on the tier', async () => {
      renderPanel();

      chooseBudget(3);
      await screen.findByTestId('contextRunSettingsKnobs');
      expect(screen.getByTestId('contextRunSettingsBudgetBadge')).toHaveTextContent(
        'Custom (based on Normal)'
      );
      await userEvent.selectOptions(screen.getByTestId('contextRunSettingsLearnEvery'), '6h');
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() =>
        expect(mockActions.save).toHaveBeenCalledWith({
          budget: 'custom',
          based_on: 'normal',
          knobs: { learn_every: '6h' },
        })
      );
    });

    it('starts Custom from the tier picked and not saved, with its values', async () => {
      renderPanel(
        normalRunSettings({
          budget: 'light',
          knobs: {
            ...normalRunSettings().knobs,
            learn_every: { value: '48h', available: 'available' },
            link_relationships: { value: false, available: 'available' },
            tidy_up: {
              value: { enabled: false, every: '24h', mode: 'report' },
              available: 'available',
            },
            analyze_feedback_every: { value: '7d', available: 'available' },
          },
        })
      );

      chooseBudget(2);
      await waitFor(() =>
        expect(screen.getByTestId('contextRunSettingsBudgetBadge')).toHaveTextContent('Heavy')
      );
      chooseBudget(3);

      await screen.findByTestId('contextRunSettingsKnobs');
      expect(screen.getByTestId('contextRunSettingsBudgetBadge')).toHaveTextContent(
        'Custom (based on Heavy)'
      );
      expect(screen.getByTestId('contextRunSettingsLearnEvery')).toHaveValue('6h');
      expect(screen.getByTestId('contextRunSettingsTidyUpSwitch')).toBeChecked();
      expect(screen.queryByTestId('contextRunSettingsLinkSwitch')).not.toBeInTheDocument();
      expect(screen.getByTestId('contextRunSettingsFeedbackEvery')).toHaveValue('12h');
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));
      await waitFor(() =>
        expect(mockActions.save).toHaveBeenCalledWith(
          expect.objectContaining({
            budget: 'custom',
            based_on: 'heavy',
            knobs: expect.objectContaining({ learn_every: '6h' }),
          })
        )
      );
    });

    it('explains before confirming that a tier cannot be applied, and does not allow it', async () => {
      mockActions.dryRun.mockResolvedValue({
        overwrites: [],
        blocked_reason: 'The signal time range (now-1d) must cover at least one schedule interval.',
      });
      renderPanel();

      chooseBudget(0);

      const modal = await screen.findByTestId('contextRunSettingsSwitchModal');
      expect(within(modal).getByTestId('contextRunSettingsSwitchBlocked')).toHaveTextContent(
        'The signal time range (now-1d)'
      );
      expect(within(modal).getByRole('button', { name: 'Switch to Light' })).toBeDisabled();
      await userEvent.click(within(modal).getByRole('button', { name: 'Cancel' }));
      expect(screen.getByTestId('contextRunSettingsBudgetBadge')).toHaveTextContent('Normal');
      expect(screen.queryByTestId('contextAiIndexSettingsSaveBar')).not.toBeInTheDocument();
    });

    it('counts a tier carried into Custom once, and only what is changed after it on top', async () => {
      renderPanel(
        normalRunSettings({
          budget: 'light',
          knobs: {
            ...normalRunSettings().knobs,
            learn_every: { value: '48h', available: 'available' },
            link_relationships: { value: false, available: 'available' },
            tidy_up: {
              value: { enabled: false, every: '24h', mode: 'report' },
              available: 'available',
            },
            analyze_feedback_every: { value: '7d', available: 'available' },
          },
        })
      );

      chooseBudget(2);
      await waitFor(() =>
        expect(screen.getByTestId('contextRunSettingsBudgetBadge')).toHaveTextContent('Heavy')
      );
      chooseBudget(3);
      await screen.findByTestId('contextRunSettingsKnobs');

      expect(screen.getByTestId('contextAiIndexSettingsSaveBarCount')).toHaveTextContent(
        '1 unsaved change'
      );
      await userEvent.selectOptions(screen.getByTestId('contextRunSettingsLearnEvery'), '3h');
      expect(screen.getByTestId('contextAiIndexSettingsSaveBarCount')).toHaveTextContent(
        '2 unsaved changes'
      );
    });

    it('starts Custom from the picked tier with its values while Dreaming is off', async () => {
      mockActions.dryRun.mockResolvedValue({
        overwrites: [{ knob: 'dreaming', now: 'Off', after: 'On' }],
      });
      const reason = 'Dreaming is off.';
      renderPanel(
        normalRunSettings({
          budget: 'custom',
          based_on: 'light',
          knobs: {
            ...normalRunSettings().knobs,
            dreaming: { value: false, available: 'available' },
            learn_every: { value: '48h', available: 'disabled', reason },
            link_relationships: { value: false, available: 'disabled', reason },
            tidy_up: {
              value: { enabled: false, every: '24h', mode: 'report' },
              available: 'disabled',
              reason,
            },
          },
        })
      );

      // The budget waits for Dreaming, which is turned on first.
      await userEvent.click(screen.getByTestId('contextRunSettingsDreamingSwitch'));
      chooseBudget(2);
      const modal = await screen.findByTestId('contextRunSettingsSwitchModal');
      await userEvent.click(within(modal).getByRole('button', { name: 'Switch to Heavy' }));
      expect(screen.getByTestId('contextRunSettingsBudgetRange')).toBeEnabled();
      chooseBudget(3);

      await screen.findByTestId('contextRunSettingsKnobs');
      expect(screen.getByTestId('contextRunSettingsDreamingSwitch')).toBeChecked();
      expect(screen.getByTestId('contextRunSettingsLearnEvery')).toHaveValue('6h');
      expect(screen.getByTestId('contextRunSettingsLearnEvery')).not.toBeDisabled();
      expect(screen.getByTestId('contextRunSettingsTidyUpSwitch')).toBeChecked();
    });

    it('keeps the server list of overwrites for settings that were not edited here, such as a Mixed Learn every', async () => {
      mockActions.dryRun.mockResolvedValue({
        overwrites: [{ knob: 'learn_every', now: 'Mixed (6h, 24h)', after: '24h' }],
      });
      renderPanel(
        normalRunSettings({
          budget: 'custom',
          based_on: 'normal',
          knobs: {
            ...normalRunSettings().knobs,
            learn_every: {
              value: MIXED,
              available: 'available',
              mixed_sources: [
                { kind: 'dreaming', interval: '24h' },
                { kind: 'transcript_dreaming', interval: '6h' },
              ],
            },
          },
        })
      );

      await userEvent.selectOptions(screen.getByTestId('contextRunSettingsTidyUpEvery'), '12h');
      chooseBudget(1);

      const modal = await screen.findByTestId('contextRunSettingsSwitchModal');
      expect(modal).toHaveTextContent('Mixed (6h, 24h)');
      expect(modal).toHaveTextContent('Tidy up');
    });

    it('sends Tidy up as one setting, with only what changed', async () => {
      renderPanel();
      chooseBudget(3);
      await screen.findByTestId('contextRunSettingsKnobs');

      await userEvent.selectOptions(screen.getByTestId('contextRunSettingsTidyUpEvery'), '12h');
      await userEvent.click(screen.getByTestId('contextRunSettingsTidyUpSwitch'));
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() =>
        expect(mockActions.save).toHaveBeenCalledWith({
          budget: 'custom',
          based_on: 'normal',
          knobs: { tidy_up: { enabled: false, every: '12h' } },
        })
      );
    });

    it('lists what a tier overwrites before switching away from Custom, and keeps the values on Cancel', async () => {
      mockActions.dryRun.mockResolvedValue({
        overwrites: [{ knob: 'learn_every', now: 'Mixed (6h, 24h)', after: '24h' }],
      });
      renderPanel(normalRunSettings({ budget: 'custom', based_on: 'normal' }));

      chooseBudget(1);

      const modal = await screen.findByTestId('contextRunSettingsSwitchModal');
      expect(modal).toHaveTextContent('Switch to Normal?');
      expect(modal).toHaveTextContent('Mixed (6h, 24h)');
      expect(within(modal).getByRole('button', { name: 'Switch to Normal' })).toHaveFocus();
      await userEvent.click(within(modal).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByTestId('contextRunSettingsSwitchModal')).not.toBeInTheDocument();
      expect(screen.getByTestId('contextRunSettingsBudgetBadge')).toHaveTextContent('Custom');
      expect(mockActions.dryRun).toHaveBeenCalledWith({ budget: 'normal' });
    });

    it('closes the switch dialog with Escape without switching', async () => {
      mockActions.dryRun.mockResolvedValue({
        overwrites: [{ knob: 'tidy_up', now: 'Off', after: 'Every 24h' }],
      });
      renderPanel(normalRunSettings({ budget: 'custom', based_on: 'normal' }));
      chooseBudget(1);
      await screen.findByTestId('contextRunSettingsSwitchModal');

      await userEvent.keyboard('{Escape}');

      expect(screen.queryByTestId('contextRunSettingsSwitchModal')).not.toBeInTheDocument();
      expect(screen.getByTestId('contextRunSettingsBudgetBadge')).toHaveTextContent('Custom');
    });

    it('switches after the user confirms', async () => {
      mockActions.dryRun.mockResolvedValue({
        overwrites: [{ knob: 'tidy_up', now: 'Off', after: 'Every 24h' }],
      });
      renderPanel(normalRunSettings({ budget: 'custom', based_on: 'normal' }));
      chooseBudget(0);
      const modal = await screen.findByTestId('contextRunSettingsSwitchModal');

      await userEvent.click(within(modal).getByRole('button', { name: 'Switch to Light' }));
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() => expect(mockActions.save).toHaveBeenCalledWith({ budget: 'light' }));
    });

    it('switches without asking when the tier overwrites nothing', async () => {
      renderPanel(normalRunSettings({ budget: 'custom', based_on: 'normal' }));

      chooseBudget(1);

      await waitFor(() =>
        expect(screen.getByTestId('contextRunSettingsBudgetBadge')).toHaveTextContent('Normal')
      );
      expect(screen.queryByTestId('contextRunSettingsSwitchModal')).not.toBeInTheDocument();
    });

    it('resets a Mixed Learn every to the tier value, and shows where it comes from', async () => {
      renderPanel(
        normalRunSettings({
          budget: 'custom',
          based_on: 'normal',
          knobs: {
            ...normalRunSettings().knobs,
            learn_every: {
              value: 'mixed',
              available: 'available',
              mixed_sources: [
                { kind: 'dreaming', interval: '24h' },
                { kind: 'transcript_dreaming', interval: '6h' },
              ],
            },
          },
        })
      );

      expect(screen.getByTestId('contextRunSettingsLearnEveryMixed')).toHaveTextContent(
        'Mixed (6h, 24h)'
      );
      await userEvent.click(screen.getByTestId('contextRunSettingsLearnEveryReset'));
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() =>
        expect(mockActions.save).toHaveBeenCalledWith(
          expect.objectContaining({ knobs: { learn_every: '24h' } })
        )
      );
    });
  });

  describe('availability', () => {
    const customWith = (knobs: Partial<RunSettingsResponse['knobs']>) =>
      normalRunSettings({
        budget: 'custom',
        based_on: 'normal',
        knobs: { ...normalRunSettings().knobs, ...knobs },
      });

    it('hides the memory knobs while memory is off', () => {
      renderPanel(
        customWith({
          dreaming: { value: false, available: 'hidden' },
          learn_every: { value: '24h', available: 'hidden' },
          link_relationships: { value: true, available: 'hidden' },
          tidy_up: {
            value: { enabled: false, every: '24h', mode: 'report' },
            available: 'hidden',
          },
        })
      );

      expect(screen.queryByTestId('contextRunSettingsLearnEvery')).not.toBeInTheDocument();
      expect(screen.queryByTestId('contextRunSettingsLinkSwitch')).not.toBeInTheDocument();
      expect(screen.queryByTestId('contextRunSettingsTidyUpSwitch')).not.toBeInTheDocument();
      expect(screen.getByTestId('contextRunSettingsFeedbackEvery')).toBeInTheDocument();
    });

    it('disables the memory knobs while dreaming is not set up', () => {
      renderPanel(
        customWith({
          dreaming: { value: false, available: 'disabled', reason: 'Dreaming is not set up yet.' },
          learn_every: {
            value: '24h',
            available: 'disabled',
            reason: 'Dreaming is not set up yet.',
          },
          link_relationships: { value: true, available: 'disabled' },
          tidy_up: {
            value: { enabled: false, every: '24h', mode: 'report' },
            available: 'disabled',
          },
        })
      );

      expect(screen.getByTestId('contextRunSettingsLearnEvery')).toBeDisabled();
      expect(screen.getByTestId('contextRunSettingsTidyUpSwitch')).toBeDisabled();
    });

    it('hides Analyze feedback every without feedback analysis', () => {
      renderPanel(customWith({ analyze_feedback_every: { value: null, available: 'hidden' } }));

      expect(screen.queryByTestId('contextRunSettingsFeedbackEvery')).not.toBeInTheDocument();
    });

    it('disables Link relationships and Tidy up while dreaming is off', () => {
      renderPanel(
        customWith({
          dreaming: { value: false, available: 'available' },
        })
      );

      expect(screen.getByTestId('contextRunSettingsTidyUpSwitch')).toBeDisabled();
      expect(screen.getByTestId('contextRunSettingsLearnEvery')).toBeDisabled();
    });
  });

  describe('when the second save fails', () => {
    it('shows an error callout and keeps the changes unsaved', async () => {
      mockActions.save.mockResolvedValue(undefined);
      renderPanel();
      chooseBudget(2);
      await userEvent.click(await screen.findByTestId('contextAiIndexSettingsSaveBarSave'));

      expect(await screen.findByTestId('contextRunSettingsSaveFailed')).toBeInTheDocument();
      expect(screen.getByTestId('contextRunSettingsSaveFailed')).toHaveTextContent(
        'The budget and settings were not saved'
      );
      expect(screen.getByTestId('contextAiIndexSettingsSaveBarCount')).toHaveTextContent(
        '1 unsaved change'
      );
    });
  });

  describe.each([
    [
      'without Context Engine write access',
      () => mockCanWrite.mockReturnValue(false),
      /write access/,
    ],
    [
      'without the Workflows update privilege',
      () =>
        mockCapabilities.mockReturnValue({
          ...createMockWorkflowsCapabilities(),
          canUpdateWorkflow: false,
        }),
      /Workflows update privilege/,
    ],
  ])('as a viewer %s', (_name, restrict, reason) => {
    beforeEach(() => restrict());

    it('holds the switch, the budget and the settings still, and says why', () => {
      renderPanel(normalRunSettings({ budget: 'custom', based_on: 'normal' }));

      expect(screen.getByTestId('contextRunSettingsRunAutomations')).toBeDisabled();
      expect(screen.getByTestId('contextRunSettingsBudgetRange')).toBeDisabled();
      expect(screen.getByTestId('contextRunSettingsResetToTier')).toBeDisabled();
      expect(screen.getByTestId('contextRunSettingsLearnEvery')).toBeDisabled();
      expect(screen.getByTestId('contextRunSettingsTidyUpSwitch')).toBeDisabled();
      expect(screen.getByTestId('contextRunSettingsReadOnly')).toHaveTextContent(reason);
    });

    it('sends no request when the budget or the switch is tried', async () => {
      renderPanel();

      chooseBudget(2);
      fireEvent.click(screen.getByTestId('contextRunSettingsRunAutomations'));

      expect(mockActions.dryRun).not.toHaveBeenCalled();
      expect(mockActions.pause).not.toHaveBeenCalled();
      expect(mockActions.save).not.toHaveBeenCalled();
    });

    it('holds Resume all', () => {
      renderPanel(
        normalRunSettings({
          status: 'partly_paused',
          paused_automations: [{ workflow_id: 'w', name: 'w', kind: 'transcript_dreaming' }],
        })
      );

      expect(screen.getByTestId('contextRunSettingsResumeAll')).toBeDisabled();
    });
  });

  it('shows no read-only note to a user who may write', () => {
    renderPanel();

    expect(screen.queryByTestId('contextRunSettingsReadOnly')).not.toBeInTheDocument();
    expect(screen.getByTestId('contextRunSettingsRunAutomations')).toBeEnabled();
  });

  describe('while dreaming is not on', () => {
    const notSetUp = () =>
      normalRunSettings({
        budget: 'normal',
        dreaming_status: 'not_set_up',
        knobs: {
          ...normalRunSettings().knobs,
          dreaming: { value: false, available: 'disabled', reason: 'Dreaming is not set up yet.' },
          learn_every: { value: '24h', available: 'disabled' },
          link_relationships: { value: true, available: 'disabled' },
          tidy_up: {
            value: { enabled: false, every: '24h', mode: 'report' },
            available: 'disabled',
          },
        },
      });

    it('holds the budget still and says to set dreaming up', () => {
      renderPanel(notSetUp());

      expect(screen.getByTestId('contextRunSettingsBudgetRange')).toBeDisabled();
      expect(screen.getByTestId('contextRunSettingsBudgetLocked')).toHaveTextContent(
        'Set up dreaming to change the budget'
      );
    });

    it('does not offer to set dreaming up when it cannot be set up for the AI index', () => {
      const base = notSetUp();
      renderPanel({
        ...base,
        knobs: { ...base.knobs, dreaming: { value: false, available: 'hidden' } },
      });

      expect(screen.getByTestId('contextRunSettingsBudgetRange')).toBeDisabled();
      expect(screen.getByTestId('contextRunSettingsBudgetLocked')).toHaveTextContent(
        'The budget applies to dreaming, which is not available for this AI index.'
      );
    });

    it('sends no request for a budget tried while locked', () => {
      renderPanel(notSetUp());

      chooseBudget(2);

      expect(mockActions.dryRun).not.toHaveBeenCalled();
      expect(mockActions.save).not.toHaveBeenCalled();
    });

    it('holds the budget and the settings still while dreaming is off, but lets Dreaming be turned on', async () => {
      renderPanel(
        normalRunSettings({
          budget: 'custom',
          based_on: 'normal',
          dreaming_status: 'paused',
          knobs: {
            ...normalRunSettings().knobs,
            dreaming: { value: false, available: 'available' },
            learn_every: { value: '24h', available: 'disabled', reason: 'Dreaming is off.' },
            tidy_up: {
              value: { enabled: true, every: '24h', mode: 'report' },
              available: 'disabled',
            },
          },
        })
      );

      expect(screen.getByTestId('contextRunSettingsBudgetRange')).toBeDisabled();
      expect(screen.getByTestId('contextRunSettingsResetToTier')).toBeDisabled();
      expect(screen.getByTestId('contextRunSettingsBudgetLocked')).toHaveTextContent(
        'Dreaming is off'
      );
      expect(screen.getByTestId('contextRunSettingsLearnEvery')).toBeDisabled();
      expect(screen.getByTestId('contextRunSettingsDreamingSwitch')).toBeEnabled();

      await userEvent.click(screen.getByTestId('contextRunSettingsDreamingSwitch'));

      expect(screen.getByTestId('contextRunSettingsBudgetRange')).toBeEnabled();
      expect(screen.queryByTestId('contextRunSettingsBudgetLocked')).not.toBeInTheDocument();
      expect(screen.getByTestId('contextRunSettingsLearnEvery')).toBeEnabled();
    });

    it('leaves the budget open while dreaming is on', () => {
      renderPanel();

      expect(screen.getByTestId('contextRunSettingsBudgetRange')).toBeEnabled();
      expect(screen.queryByTestId('contextRunSettingsBudgetLocked')).not.toBeInTheDocument();
    });
  });
});
