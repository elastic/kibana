/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { createMockWorkflowsCapabilities } from '@kbn/workflows-ui/mocks';
import { ExecutionStatus } from '@kbn/workflows';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import type { AiIndexDreamingConfig } from '../../../../../common/dreaming';
import type { AiIndexHttpItem } from '../../../../../common/http_api/ai_indices';
import type { RunSettingsResponse } from '../../../../../common/http_api/run_settings';
import { useAiIndexDreaming } from '../../../hooks/use_ai_index_dreaming';
import { useDreamingTemplates } from '../../../hooks/use_dreaming_templates';
import type { LatestWorkflowExecution } from '../../../hooks/use_latest_workflow_execution';
import { useRunSettings } from '../../../hooks/use_run_settings';
import { useSaveDreamingConfig } from '../../../hooks/use_save_dreaming_config';
import { DreamingPanel } from './dreaming_panel';
import { managedRow, normalRunSettings } from './run_settings_fixture';
import { SettingsSaveBarProvider } from './settings_save_bar';

jest.mock('../../../hooks/use_ai_index_dreaming', () => ({ useAiIndexDreaming: jest.fn() }));
jest.mock('../../../hooks/use_run_settings', () => ({ useRunSettings: jest.fn() }));
const mockSaveRunSettings = jest.fn();
jest.mock('../../../hooks/use_run_settings_actions', () => ({
  useRunSettingsActions: () => ({ save: mockSaveRunSettings }),
}));
jest.mock('../../../hooks/use_save_dreaming_config', () => ({ useSaveDreamingConfig: jest.fn() }));
jest.mock('../../../hooks/use_dreaming_templates', () => ({ useDreamingTemplates: jest.fn() }));
jest.mock('../../../hooks/use_ki_type_counts', () => ({
  useKiTypeCounts: () => ({
    data: {
      types: [
        { type: 'fact.preference', count: 100 },
        { type: 'fact.decision', count: 28 },
        { type: 'entity.customer', count: 31 },
        { type: 'memory.relationship', count: 44 },
      ],
      truncated: false,
    },
  }),
}));
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: { getUrlForApp: (_app: string, { path }: { path: string }) => `/wf${path}` },
    },
  }),
}));
const mockLatest = jest.fn();
jest.mock('../../../hooks/use_latest_workflow_execution', () => ({
  useLatestWorkflowExecution: () => mockLatest(),
}));
const mockCapabilities = jest.fn(() => createMockWorkflowsCapabilities());
jest.mock('@kbn/workflows-ui', () => ({
  ...jest.requireActual('@kbn/workflows-ui'),
  useWorkflowsCapabilities: () => mockCapabilities(),
}));

const saveConfig = jest.fn();

const factsOnly: AiIndexDreamingConfig = {
  enabled: true,
  instructions: 'Record fixes.',
  schedule: { interval: '6h' },
  maintenance: { enabled: true, mode: 'apply', schedule: { interval: '12h' } },
  facts: [{ type: 'solution' }, { type: 'policy' }],
};

const aiIndex: AiIndexHttpItem = {
  id: 'tickets',
  managed: false,
  dest: { type: 'index', value: 'ai-index-idx-tickets' },
  automations: [],
  sources: [],
  traces: [],
  date_created: '2026-11-01T00:00:00.000Z',
  date_modified: '2026-11-01T00:00:00.000Z',
};

const eightTemplates = Array.from({ length: 8 }, (_, index) => ({
  id: `template_${index}`,
  name: `Template ${index}`,
  description: `Description ${index}`,
  summary: `Summary ${index}.`,
  rationale: 'Because.',
  dreaming: {
    facts: [{ type: `fact_${index}` }],
    entities: { nodes: [{ type: `entity_${index}` }] },
    relationships: [{ type: `link_${index}`, from: [`entity_${index}`], to: [`entity_${index}`] }],
  },
}));

const idle: LatestWorkflowExecution = {
  executions: [],
  unavailableWorkflowIds: [],
  isRunning: false,
  activeExecutionId: undefined,
  activeWorkflowId: undefined,
  isError: false,
  isLoading: false,
};

const renderPanel = (
  dreaming: AiIndexDreamingConfig | undefined,
  runSettings: RunSettingsResponse = normalRunSettings()
) => {
  jest.mocked(useAiIndexDreaming).mockReturnValue({
    dreaming,
    workflowIds: dreaming?.enabled ? ['wf-dreaming', 'wf-transcripts'] : [],
    isLoading: false,
    isError: false,
  });
  jest.mocked(useRunSettings).mockReturnValue({ runSettings, isLoading: false, isError: false });
  return render(
    <I18nProvider>
      <EuiProvider>
        <SettingsSaveBarProvider>
          <DreamingPanel aiIndex={aiIndex} />
        </SettingsSaveBarProvider>
      </EuiProvider>
    </I18nProvider>
  );
};

describe('DreamingPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLatest.mockReturnValue(idle);
    mockCapabilities.mockReturnValue(createMockWorkflowsCapabilities());
    saveConfig.mockResolvedValue(true);
    mockSaveRunSettings.mockResolvedValue({ budget: 'normal' });
    jest.mocked(useSaveDreamingConfig).mockReturnValue({ saveConfig, isSaving: false });
    jest.mocked(useDreamingTemplates).mockReturnValue({
      templates: eightTemplates,
      isLoading: false,
      error: undefined,
    });
  });

  it('shows a skeleton while the config loads', () => {
    jest.mocked(useAiIndexDreaming).mockReturnValue({
      dreaming: undefined,
      workflowIds: [],
      isLoading: true,
      isError: false,
    });
    jest.mocked(useRunSettings).mockReturnValue({
      runSettings: undefined,
      isLoading: true,
      isError: false,
    });
    render(
      <I18nProvider>
        <EuiProvider>
          <DreamingPanel aiIndex={aiIndex} />
        </EuiProvider>
      </I18nProvider>
    );

    expect(screen.getByTestId('contextAiIndexDreamingLoading')).toBeInTheDocument();
  });

  describe('when dreaming is set up', () => {
    it('shows an Active status, the stats, the instructions and what dreaming learns', () => {
      renderPanel(factsOnly);

      expect(screen.getByTestId('contextAiIndexDreamingStatusBadge')).toHaveTextContent('Active');
      expect(screen.getByTestId('contextAiIndexDreamingLastRun')).toHaveTextContent('Never run');
      expect(screen.getByTestId('contextAiIndexDreamingLearned')).toHaveTextContent(
        '128 facts, 31 entities, 44 links'
      );
      expect(screen.getByTestId('contextAiIndexDreamingInstructions')).toHaveValue('Record fixes.');
      expect(screen.getByText('What dreaming learns')).toBeInTheDocument();
    });

    it('has no on/off switch, Run now, schedule, maintenance or JSON row', () => {
      renderPanel(factsOnly);
      const panel = screen.getByTestId('contextAiIndexDreamingPanel');

      expect(within(panel).queryByRole('switch', { name: /dream on a schedule/i })).toBeNull();
      expect(within(panel).queryByTestId('contextAiIndexDreamingEnabled')).toBeNull();
      expect(within(panel).queryByText(/run now/i)).toBeNull();
      expect(within(panel).queryByText('Schedule')).toBeNull();
      expect(within(panel).queryByText('Maintenance')).toBeNull();
      expect(within(panel).queryByText('View JSON')).toBeNull();
      expect(within(panel).queryByTestId('contextAiIndexDreamingInterval')).toBeNull();
    });

    it('shows Running with a link to the run', () => {
      mockLatest.mockReturnValue({
        ...idle,
        isRunning: true,
        activeExecutionId: 'exec-1',
        activeWorkflowId: 'wf-dreaming',
      });
      renderPanel(factsOnly);

      expect(screen.getByTestId('contextAiIndexDreamingStatusBadge')).toHaveTextContent('Running');
      expect(screen.getByTestId('contextAiIndexDreamingViewRun')).toHaveAttribute(
        'href',
        expect.stringContaining('exec-1')
      );
    });

    it('links View run to the workflow the run in progress belongs to', () => {
      mockLatest.mockReturnValue({
        ...idle,
        isRunning: true,
        activeExecutionId: 'exec-7',
        activeWorkflowId: 'wf-transcripts',
      });
      renderPanel(factsOnly);

      const href = screen.getByTestId('contextAiIndexDreamingViewRun').getAttribute('href');
      expect(href).toContain('wf-transcripts');
      expect(href).toContain('exec-7');
      expect(href).not.toContain('wf-dreaming');
    });

    it('says the status is unavailable, not Never run, when the history could not be read', () => {
      mockLatest.mockReturnValue({
        ...idle,
        executions: [],
        unavailableWorkflowIds: ['wf-dreaming', 'wf-transcripts'],
        isError: true,
      });
      renderPanel(factsOnly);

      expect(screen.getByTestId('contextAiIndexDreamingLastRun')).toHaveTextContent(
        'Status unavailable'
      );
      expect(screen.getByTestId('contextAiIndexDreamingLastRun')).not.toHaveTextContent(
        'Never run'
      );
    });

    it('shows Paused with a callout while Run automations is off', () => {
      renderPanel(
        factsOnly,
        normalRunSettings({
          status: 'paused',
          dreaming_status: 'paused',
          pause: { paused: true },
        })
      );

      expect(screen.getByTestId('contextAiIndexDreamingStatusBadge')).toHaveTextContent('Paused');
      expect(screen.getByTestId('contextAiIndexDreamingPausedCallout')).toHaveTextContent(
        'Paused because Run automations is off in Effort and cost. Changes apply when you resume.'
      );
      expect(screen.getByTestId('contextAiIndexDreamingNextRun')).toHaveTextContent('Paused');
    });

    it('shows Partly paused as a badge only, leaving the callout to Effort and cost', () => {
      renderPanel(factsOnly, normalRunSettings({ dreaming_status: 'partly_paused' }));

      expect(screen.getByTestId('contextAiIndexDreamingStatusBadge')).toHaveTextContent(
        'Partly paused'
      );
      expect(screen.queryByTestId('contextAiIndexDreamingPausedCallout')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /resume/i })).not.toBeInTheDocument();
    });

    it('shows Partly paused next to Failing, so neither state hides the other', () => {
      mockLatest.mockReturnValue({
        ...idle,
        executions: [
          {
            workflowId: 'system-dreaming-tickets',
            execution: {
              id: 'exec-9',
              status: ExecutionStatus.FAILED,
              startedAt: '2026-12-01T00:00:00.000Z',
              error: { type: 'Error', message: 'boom' },
            },
          },
        ],
      });
      renderPanel(factsOnly, normalRunSettings({ dreaming_status: 'partly_paused' }));

      expect(screen.getByTestId('contextAiIndexDreamingStatusBadge')).toHaveTextContent('Failing');
      expect(screen.getByTestId('contextAiIndexDreamingPartlyPausedBadge')).toHaveTextContent(
        'Partly paused'
      );
    });

    it('estimates the next run per automation and shows the earliest', () => {
      const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
      const execution = (id: string, startedAt: string) => ({
        id,
        status: ExecutionStatus.COMPLETED,
        startedAt,
      });
      mockLatest.mockReturnValue({
        ...idle,
        executions: [
          { workflowId: 'wf-dreaming', execution: execution('e1', hoursAgo(1)) },
          { workflowId: 'wf-transcripts', execution: execution('e2', hoursAgo(3)) },
        ],
      });
      renderPanel(
        factsOnly,
        normalRunSettings({
          workflows: [
            managedRow('dreaming', { workflow_id: 'wf-dreaming', interval: '24h' }),
            managedRow('transcript_dreaming', { workflow_id: 'wf-transcripts', interval: '6h' }),
          ],
        })
      );

      expect(screen.getByTestId('contextAiIndexDreamingNextRun')).toHaveTextContent(
        /in 3 hours|in about 3 hours/
      );
    });

    it('shows Failing with a callout that names the run and its error', () => {
      mockLatest.mockReturnValue({
        ...idle,
        executions: [
          {
            workflowId: 'system-dreaming-tickets',
            execution: {
              id: 'exec-9',
              status: ExecutionStatus.FAILED,
              startedAt: '2026-12-01T00:00:00.000Z',
              error: { type: 'Error', message: 'Step apply_dream_changes failed' },
            },
          },
        ],
      });
      renderPanel(
        factsOnly,
        normalRunSettings({
          workflows: [
            {
              ...normalRunSettings().workflows[0],
              workflow_id: 'system-dreaming-tickets',
            },
          ],
        })
      );

      expect(screen.getByTestId('contextAiIndexDreamingStatusBadge')).toHaveTextContent('Failing');
      const callout = screen.getByTestId('contextAiIndexDreamingFailedCallout');
      expect(callout).toHaveTextContent('The last dreaming (session memories) run failed');
      expect(callout).toHaveTextContent('Step apply_dream_changes failed');
      expect(screen.getByTestId('contextAiIndexDreamingFailedViewRun')).toHaveAttribute(
        'href',
        expect.stringContaining('exec-9')
      );
    });

    it('shows only the first line of a long error, with the full text one click away', async () => {
      const stack = `Step apply_dream_changes failed ${'x'.repeat(300)}\n    at run (a.js:1)\n    at next (b.js:2)`;
      mockLatest.mockReturnValue({
        ...idle,
        executions: [
          {
            workflowId: 'system-dreaming-tickets',
            execution: {
              id: 'exec-9',
              status: ExecutionStatus.FAILED,
              startedAt: '2026-12-01T00:00:00.000Z',
              error: { type: 'Error', message: stack },
            },
          },
        ],
      });
      renderPanel(factsOnly);

      const summary = screen.getByTestId('contextAiIndexDreamingFailedSummary');
      expect(summary.textContent?.length).toBeLessThanOrEqual(201);
      expect(summary).toHaveTextContent('Step apply_dream_changes failed');
      expect(summary).not.toHaveTextContent('at run');
      expect(screen.getByTestId('contextAiIndexDreamingFailedViewRun')).toBeInTheDocument();
      // The state is also in the title, so it does not rest on colour.
      expect(screen.getByTestId('contextAiIndexDreamingFailedCallout')).toHaveTextContent(
        'The last dreaming run failed'
      );

      expect(screen.queryByTestId('contextAiIndexDreamingFailedDetail')).not.toBeInTheDocument();
      const toggle = screen.getByTestId('contextAiIndexDreamingFailedDetailToggle');
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(toggle).toHaveTextContent('Show the full error');

      await userEvent.click(toggle);

      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(toggle).toHaveTextContent('Hide the full error');
      expect(document.getElementById(toggle.getAttribute('aria-controls') ?? '')).toContainElement(
        screen.getByTestId('contextAiIndexDreamingFailedDetail')
      );
      expect(screen.getByTestId('contextAiIndexDreamingFailedDetail')).toHaveTextContent('at next');

      await userEvent.click(toggle);

      expect(screen.queryByTestId('contextAiIndexDreamingFailedDetail')).not.toBeInTheDocument();
    });

    it('offers no detail toggle for a one-line error', () => {
      mockLatest.mockReturnValue({
        ...idle,
        executions: [
          {
            workflowId: 'system-dreaming-tickets',
            execution: {
              id: 'exec-9',
              status: ExecutionStatus.FAILED,
              startedAt: '2026-12-01T00:00:00.000Z',
              error: { type: 'Error', message: 'boom' },
            },
          },
        ],
      });
      renderPanel(factsOnly);

      expect(screen.getByTestId('contextAiIndexDreamingFailedSummary')).toHaveTextContent('boom');
      expect(
        screen.queryByTestId('contextAiIndexDreamingFailedDetailToggle')
      ).not.toBeInTheDocument();
    });

    it('has no changes after a relationship type is saved unchanged', () => {
      renderPanel({
        ...factsOnly,
        entities: { nodes: [{ type: 'issue' }, { type: 'product_area' }] },
        relationships: [
          {
            type: 'affects',
            description: 'An issue affects a product area.',
            from: ['issue'],
            to: ['product_area'],
          },
        ],
      });

      fireEvent.click(screen.getByTestId('contextDreamingConfigRelationship-affects-edit'));
      fireEvent.click(screen.getByTestId('contextDreamingTypeModalSave'));

      expect(screen.queryByTestId('contextAiIndexSettingsSaveBarSave')).not.toBeInTheDocument();
      expect(screen.queryByTestId('contextAiIndexDreamingDraftError')).not.toBeInTheDocument();
    });

    it('says why the types cannot be saved while a relationship end names no entity type', () => {
      renderPanel({
        ...factsOnly,
        entities: { nodes: [{ type: 'issue' }, { type: 'product_area' }] },
        relationships: [{ type: 'affects', from: ['issue'], to: ['product_area'] }],
      });

      fireEvent.click(screen.getByTestId('contextDreamingConfigEntity-issue-delete'));
      fireEvent.click(screen.getByTestId('contextDreamingConfigEntity-product_area-delete'));

      expect(screen.getByTestId('contextAiIndexDreamingDraftError')).toHaveTextContent(
        'A relationship type has an end with no entity types'
      );
      expect(screen.getByTestId('contextAiIndexSettingsSaveBarSave')).toBeDisabled();
    });

    it('saves edited instructions with the tab save bar, keeping everything else of the config', async () => {
      renderPanel(factsOnly);

      await userEvent.clear(screen.getByTestId('contextAiIndexDreamingInstructions'));
      await userEvent.type(
        screen.getByTestId('contextAiIndexDreamingInstructions'),
        'Record the fix.'
      );
      expect(screen.getByTestId('contextAiIndexSettingsSaveBarCount')).toHaveTextContent(
        '1 unsaved change'
      );
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() =>
        expect(saveConfig).toHaveBeenCalledWith({
          aiIndexId: 'tickets',
          config: expect.objectContaining({
            enabled: true,
            instructions: 'Record the fix.',
            schedule: { interval: '6h' },
            maintenance: { enabled: true, mode: 'apply', schedule: { interval: '12h' } },
            facts: [{ type: 'solution' }, { type: 'policy' }],
          }),
        })
      );
    });

    it('keeps dreaming off when it was off', async () => {
      renderPanel(
        { ...factsOnly, enabled: false },
        normalRunSettings({ dreaming_status: 'paused' })
      );

      await userEvent.type(screen.getByTestId('contextAiIndexDreamingInstructions'), '!');
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() =>
        expect(saveConfig).toHaveBeenCalledWith({
          aiIndexId: 'tickets',
          config: expect.objectContaining({ enabled: false }),
        })
      );
      expect(screen.getByTestId('contextAiIndexDreamingPausedCallout')).toHaveTextContent(
        'Dreaming is off'
      );
    });

    it('shows the conflict resolution slider, on auto unless one is saved', () => {
      renderPanel(factsOnly);

      const slider = screen.getByTestId('contextAiIndexMaintenanceConflictResolution');
      expect(slider).toHaveValue('3');
      expect(slider).toHaveAttribute('aria-valuetext', 'Auto');
    });

    it('has no conflict resolution slider while tidy up is off', () => {
      renderPanel({ ...factsOnly, maintenance: { enabled: false } });

      expect(
        screen.queryByTestId('contextAiIndexMaintenanceConflictResolution')
      ).not.toBeInTheDocument();
    });

    it('saves the chosen conflict resolution, keeping the other saved maintenance settings', async () => {
      renderPanel({
        ...factsOnly,
        maintenance: {
          enabled: true,
          mode: 'report',
          schedule: { interval: '12h' },
          neighbors: 8,
          max_model_removals_percent: 10,
          conflict_resolution: 'conservative',
        },
      });

      const slider = screen.getByTestId('contextAiIndexMaintenanceConflictResolution');
      expect(slider).toHaveValue('1');
      fireEvent.change(slider, { target: { value: '0' } });
      expect(
        screen.getByText('Every changed value and conflict is left for a person to review.')
      ).toBeInTheDocument();
      expect(screen.getByTestId('contextAiIndexSettingsSaveBarCount')).toHaveTextContent(
        '1 unsaved change'
      );
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() =>
        expect(saveConfig).toHaveBeenCalledWith({
          aiIndexId: 'tickets',
          config: expect.objectContaining({
            maintenance: {
              enabled: true,
              mode: 'report',
              schedule: { interval: '12h' },
              neighbors: 8,
              max_model_removals_percent: 10,
              conflict_resolution: 'review_all',
            },
          }),
        })
      );
    });

    it('saves the chosen conflict resolution with tidy up on while no maintenance config is saved', async () => {
      const { maintenance: _maintenance, ...noMaintenance } = factsOnly;
      renderPanel(noMaintenance);

      fireEvent.change(screen.getByTestId('contextAiIndexMaintenanceConflictResolution'), {
        target: { value: '2' },
      });
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() =>
        expect(saveConfig).toHaveBeenCalledWith({
          aiIndexId: 'tickets',
          config: expect.objectContaining({
            maintenance: { enabled: true, conflict_resolution: 'balanced' },
          }),
        })
      );
    });

    it('saves no maintenance config while none is saved and the slider is untouched', async () => {
      const { maintenance: _maintenance, ...noMaintenance } = factsOnly;
      renderPanel(noMaintenance);

      await userEvent.type(screen.getByTestId('contextAiIndexDreamingInstructions'), '!');
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() => expect(saveConfig).toHaveBeenCalled());
      expect(saveConfig.mock.calls[0][0].config).not.toHaveProperty('maintenance');
    });
  });

  describe('when dreaming is not set up', () => {
    const notSetUp = normalRunSettings({
      dreaming_status: 'not_set_up',
      status: 'no_automations',
      workflows: [],
    });

    it('starts with the starting point picker and no stats', () => {
      renderPanel(undefined, notSetUp);

      expect(screen.getByTestId('contextAiIndexDreamingStatusBadge')).toHaveTextContent(
        'Not set up'
      );
      expect(screen.getByTestId('contextDreamingStartingPoint')).toBeInTheDocument();
      expect(screen.queryByTestId('contextAiIndexDreamingLastRun')).not.toBeInTheDocument();
    });

    it('offers the eight server templates and Start from scratch', async () => {
      renderPanel(undefined, notSetUp);

      await userEvent.click(screen.getByTestId('contextDreamingStartingPoint'));

      for (const { id } of eightTemplates) {
        expect(await screen.findByTestId(`contextDreamingStartingPoint-${id}`)).toBeInTheDocument();
      }
      expect(screen.getByTestId('contextDreamingStartingPoint-custom')).toHaveTextContent(
        'Start from scratch'
      );
    });

    it('fills the instructions and types from the starting point, and turns dreaming on at the first save', async () => {
      renderPanel(undefined, notSetUp);

      await userEvent.click(screen.getByTestId('contextDreamingStartingPoint'));
      fireEvent.click(await screen.findByTestId('contextDreamingStartingPoint-template_2'));

      expect(screen.getByTestId('contextAiIndexDreamingInstructions')).toHaveValue('Summary 2.');
      expect(screen.getByTestId('contextDreamingConfigEntitiesSwitch')).toBeChecked();
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() =>
        expect(saveConfig).toHaveBeenCalledWith({
          aiIndexId: 'tickets',
          config: expect.objectContaining({
            enabled: true,
            instructions: 'Summary 2.',
            facts: [{ type: 'fact_2' }],
            entities: { nodes: [{ type: 'entity_2' }] },
            relationships: [{ type: 'link_2', from: ['entity_2'], to: ['entity_2'] }],
          }),
        })
      );
      const { config } = saveConfig.mock.calls[0][0];
      expect(config).not.toHaveProperty('schedule');
    });

    it('stores the budget the panel shows before the first save, so dreaming lands on it', async () => {
      const calls: string[] = [];
      mockSaveRunSettings.mockImplementation(async () => (calls.push('budget'), {}));
      saveConfig.mockImplementation(async () => (calls.push('content'), true));
      renderPanel(undefined, notSetUp);

      await userEvent.click(screen.getByTestId('contextDreamingStartingPoint'));
      fireEvent.click(await screen.findByTestId('contextDreamingStartingPoint-template_1'));
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() => expect(calls).toEqual(['budget', 'content']));
      expect(mockSaveRunSettings).toHaveBeenCalledWith({ budget: 'normal', budget_only: true });
    });

    it('sets dreaming up on its defaults, and says so, without the Workflows update privilege', async () => {
      mockCapabilities.mockReturnValue({
        ...createMockWorkflowsCapabilities(),
        canUpdateWorkflow: false,
      });
      renderPanel(undefined, notSetUp);

      expect(screen.getByTestId('contextAiIndexDreamingNoBudgetAccess')).toHaveTextContent(
        'Workflows update privilege'
      );
      await userEvent.click(screen.getByTestId('contextDreamingStartingPoint'));
      fireEvent.click(await screen.findByTestId('contextDreamingStartingPoint-template_1'));
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() => expect(saveConfig).toHaveBeenCalled());
      expect(mockSaveRunSettings).not.toHaveBeenCalled();
    });

    it('does not save the content when the budget could not be stored', async () => {
      mockSaveRunSettings.mockResolvedValue(undefined);
      renderPanel(undefined, notSetUp);

      await userEvent.click(screen.getByTestId('contextDreamingStartingPoint'));
      fireEvent.click(await screen.findByTestId('contextDreamingStartingPoint-template_1'));
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() => expect(mockSaveRunSettings).toHaveBeenCalled());
      expect(saveConfig).not.toHaveBeenCalled();
    });

    it('holds the instructions and types still while a save is under way', async () => {
      let finish: (value: boolean) => void = () => {};
      saveConfig.mockReturnValue(new Promise<boolean>((resolve) => (finish = resolve)));
      renderPanel(factsOnly);
      await userEvent.type(screen.getByTestId('contextAiIndexDreamingInstructions'), '!');

      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() =>
        expect(screen.getByTestId('contextAiIndexDreamingInstructions')).toBeDisabled()
      );
      finish(true);
      await waitFor(() =>
        expect(screen.getByTestId('contextAiIndexDreamingInstructions')).not.toBeDisabled()
      );
    });

    it('does not store a budget when saving content of dreaming that is set up', async () => {
      renderPanel(factsOnly);

      await userEvent.type(screen.getByTestId('contextAiIndexDreamingInstructions'), '!');
      await userEvent.click(screen.getByTestId('contextAiIndexSettingsSaveBarSave'));

      await waitFor(() => expect(saveConfig).toHaveBeenCalled());
      expect(mockSaveRunSettings).not.toHaveBeenCalled();
    });

    it('cannot save before something is learned', async () => {
      renderPanel(undefined, notSetUp);

      await userEvent.click(screen.getByTestId('contextDreamingStartingPoint'));
      fireEvent.click(await screen.findByTestId('contextDreamingStartingPoint-custom'));

      expect(screen.getByTestId('contextAiIndexSettingsSaveBarSave')).toBeDisabled();
    });
  });
});
