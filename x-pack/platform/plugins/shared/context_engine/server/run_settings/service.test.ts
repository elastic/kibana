/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { PluginScopedManagedWorkflowsApi } from '@kbn/workflows/server/types';
import type { AiIndexItem } from '../../common/http_api/ai_indices';
import type { AiIndexService, RunSettingsIntentPatch } from '../ai_indices/service';
import type { DreamingScheduleService, DreamingWorkflowsApi } from '../dreaming/schedule';
import type { FeedbackAnalysisScheduleService } from '../feedback_analysis/schedule';
import { RunSettingsValidationError, RunSettingsWorkflowNotFoundError } from './errors';
import { managedWorkflowIdFor } from './managed_automations';
import { createRunSettingsService } from './service';
import { SPACE, aiIndexOf, normalDreaming } from './test_helpers';

const request = httpServerMock.createKibanaRequest();

describe('createRunSettingsService', () => {
  let stored: AiIndexItem;
  let aiIndexService: { get: jest.Mock; updateRunSettings: jest.Mock };
  let dreamingSchedule: jest.Mocked<Pick<DreamingScheduleService, 'reconcile'>>;
  let feedbackSchedule: jest.Mocked<Pick<FeedbackAnalysisScheduleService, 'reconcile'>>;
  let workflowsManagement: { getWorkflow: jest.Mock; updateWorkflow: jest.Mock };
  let client: { getInstalledWorkflowState: jest.Mock };
  let recordCreatedWhilePaused: jest.Mock;
  /** Workflows installed by id; a managed one holds its stored interval. */
  let installedManaged: Map<string, number>;

  const create = () =>
    createRunSettingsService({
      logger: loggingSystemMock.createLogger(),
      getAiIndexService: () => aiIndexService as unknown as AiIndexService,
      getDreamingScheduleService: () => dreamingSchedule as unknown as DreamingScheduleService,
      getFeedbackAnalysisScheduleService: () =>
        feedbackSchedule as unknown as FeedbackAnalysisScheduleService,
      getManagedWorkflowsClient: async () => client as unknown as PluginScopedManagedWorkflowsApi,
      getWorkflowsManagement: async () => workflowsManagement as unknown as DreamingWorkflowsApi,
      recordCreatedWhilePaused,
    });
  const params = { aiIndexId: 'support', spaceId: SPACE, request, memoryEnabled: true };

  beforeEach(() => {
    stored = aiIndexOf({
      dreaming: normalDreaming,
      feedback_analysis: { enabled: true, schedule: { interval: '24h' } },
      run_automations: { budget: 'normal' },
      automations: [{ type: 'workflow', value: 'custom-1' }],
    });
    installedManaged = new Map(
      (
        [
          'dreaming',
          'transcript_dreaming',
          'relationships',
          'tidy_up',
          'feedback_analysis',
        ] as const
      ).map((kind) => [managedWorkflowIdFor(kind, 'support', SPACE), 1440])
    );
    aiIndexService = {
      get: jest.fn(async () => stored),
      updateRunSettings: jest.fn(
        async (
          _id: string,
          _space: string,
          update: (current: AiIndexItem) => RunSettingsIntentPatch | undefined
        ) => {
          const patch = update(stored);
          stored = { ...stored, ...patch };
          return stored;
        }
      ),
    };
    dreamingSchedule = { reconcile: jest.fn().mockResolvedValue({ installed: [] }) };
    feedbackSchedule = { reconcile: jest.fn().mockResolvedValue({ installed: false }) };
    client = {
      getInstalledWorkflowState: jest.fn(async (workflowId: string) => {
        const minutes = installedManaged.get(workflowId);
        return minutes === undefined
          ? null
          : { templateValues: { intervalMinutes: minutes, maintenanceIntervalMinutes: minutes } };
      }),
    };
    workflowsManagement = {
      getWorkflow: jest.fn(async (workflowId: string) =>
        workflowId === 'custom-1'
          ? {
              name: 'My automation',
              enabled: true,
              valid: true,
              yaml: 'name: x\ntriggers:\n  - type: scheduled\n    with:\n      every: 60m\n',
              definition: { triggers: [{ type: 'scheduled', with: { every: '60m' } }] },
            }
          : { name: workflowId, enabled: true, valid: true }
      ),
      updateWorkflow: jest.fn().mockResolvedValue(undefined),
    };
    recordCreatedWhilePaused = jest.fn().mockResolvedValue(undefined);
  });

  it('reads the run settings from the document and the installed workflows', async () => {
    const settings = await create().get(params);

    expect(settings.budget).toBe('normal');
    expect(settings.workflows.map(({ owner }) => owner)).toEqual([
      'managed',
      'managed',
      'managed',
      'managed',
      'managed',
      'custom',
    ]);
  });

  describe('put', () => {
    it('writes the intent first, then applies it to the dreaming and feedback workflows in intent mode', async () => {
      dreamingSchedule.reconcile.mockImplementation(async () => {
        for (const kind of [
          'dreaming',
          'transcript_dreaming',
          'relationships',
          'tidy_up',
        ] as const) {
          installedManaged.set(managedWorkflowIdFor(kind, 'support', SPACE), 360);
        }
        return { installed: [] };
      });
      feedbackSchedule.reconcile.mockImplementation(async () => {
        installedManaged.set(managedWorkflowIdFor('feedback_analysis', 'support', SPACE), 720);
        return { installed: false };
      });

      const { warnings, budget } = await create().put({ ...params, body: { budget: 'heavy' } });

      expect(aiIndexService.updateRunSettings).toHaveBeenCalledTimes(1);
      expect(stored.dreaming?.schedule).toEqual({ interval: '6h' });
      expect(dreamingSchedule.reconcile).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'intent',
          previous: expect.objectContaining({ dreaming: normalDreaming }),
        })
      );
      expect(feedbackSchedule.reconcile).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'intent', paused: false })
      );
      expect(warnings).toEqual([]);
      expect(budget).toBe('heavy');
    });

    it('never touches a custom or template workflow when applying a tier', async () => {
      await create().put({ ...params, body: { budget: 'light' } });

      expect(workflowsManagement.updateWorkflow).not.toHaveBeenCalled();
    });

    it('forces the intervals of a knob onto its targets and keeps the rest', async () => {
      await create().put({ ...params, body: { knobs: { learn_every: '3h' } } });

      expect(dreamingSchedule.reconcile).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'preserve',
          intervalOverrides: { dreaming: '3h', transcript_dreaming: '3h', relationships: '3h' },
        })
      );
      expect(stored.run_automations).toMatchObject({ budget: 'custom', based_on: 'normal' });
    });

    it('stores only the budget on an index that never set dreaming up, installing nothing', async () => {
      stored = aiIndexOf();

      await create().put({ ...params, body: { budget: 'heavy' } });

      expect(stored.run_automations).toEqual({ budget: 'heavy' });
      expect(stored.dreaming).toBeUndefined();
      expect(dreamingSchedule.reconcile).not.toHaveBeenCalled();
      expect(feedbackSchedule.reconcile).not.toHaveBeenCalled();
    });

    it('skips the dreaming workflows while memory is off, and rejects memory knobs', async () => {
      await create().put({
        ...params,
        memoryEnabled: false,
        body: { knobs: { analyze_feedback_every: '7d' } },
      });
      expect(dreamingSchedule.reconcile).not.toHaveBeenCalled();
      expect(feedbackSchedule.reconcile).toHaveBeenCalled();

      await expect(
        create().put({ ...params, memoryEnabled: false, body: { knobs: { learn_every: '6h' } } })
      ).rejects.toThrow(RunSettingsValidationError);
    });

    it('keeps what it wrote and reports a warning when a workflow call fails', async () => {
      dreamingSchedule.reconcile.mockRejectedValue(new Error('workflows are down'));

      const { warnings } = await create().put({ ...params, body: { budget: 'heavy' } });

      expect(stored.run_automations?.budget).toBe('heavy');
      expect(warnings).toEqual([expect.stringContaining('workflows are down')]);
    });

    it('records the workflows it installs while the index is paused', async () => {
      stored = { ...stored, run_automations: { budget: 'normal', paused: true } };
      dreamingSchedule.reconcile.mockResolvedValue({ installed: ['wf-new'] });

      await create().put({ ...params, body: { knobs: { link_relationships: true } } });

      expect(recordCreatedWhilePaused).toHaveBeenCalledWith({
        aiIndexId: 'support',
        spaceId: SPACE,
        workflowIds: ['wf-new'],
      });
    });
  });

  describe('dry run', () => {
    it('lists what the tier overwrites and writes nothing', async () => {
      stored = { ...stored, run_automations: { budget: 'custom', based_on: 'normal' } };
      installedManaged.set(managedWorkflowIdFor('transcript_dreaming', 'support', SPACE), 360);

      const { overwrites } = await create().dryRun({ ...params, body: { budget: 'normal' } });

      expect(overwrites).toEqual([{ knob: 'learn_every', now: 'Mixed (6h, 24h)', after: '24h' }]);
      expect(aiIndexService.updateRunSettings).not.toHaveBeenCalled();
      expect(dreamingSchedule.reconcile).not.toHaveBeenCalled();
      expect(workflowsManagement.updateWorkflow).not.toHaveBeenCalled();
    });

    it('lists a Tidy up, Analyze feedback or Learn every row that was changed from its row, which the document does not hold', async () => {
      stored = { ...stored, run_automations: { budget: 'custom', based_on: 'normal' } };
      installedManaged.set(managedWorkflowIdFor('tidy_up', 'support', SPACE), 360);
      installedManaged.set(managedWorkflowIdFor('feedback_analysis', 'support', SPACE), 360);
      installedManaged.set(managedWorkflowIdFor('dreaming', 'support', SPACE), 360);
      for (const kind of ['transcript_dreaming', 'relationships'] as const) {
        installedManaged.set(managedWorkflowIdFor(kind, 'support', SPACE), 360);
      }

      const { overwrites } = await create().dryRun({ ...params, body: { budget: 'normal' } });

      expect(overwrites).toEqual(
        expect.arrayContaining([
          { knob: 'learn_every', now: '6h', after: '24h' },
          { knob: 'tidy_up', now: 'Every 6h', after: 'Every 24h' },
          { knob: 'analyze_feedback_every', now: '6h', after: '24h' },
        ])
      );
      expect(overwrites).toHaveLength(3);
    });

    it('does not list Analyze feedback every while no feedback workflow is installed', async () => {
      installedManaged.delete(managedWorkflowIdFor('feedback_analysis', 'support', SPACE));

      const { overwrites } = await create().dryRun({ ...params, body: { budget: 'heavy' } });

      expect(overwrites.map(({ knob }) => knob)).not.toContain('analyze_feedback_every');
      expect(overwrites.map(({ knob }) => knob)).toContain('learn_every');
    });

    it('says why a tier is blocked by the signal window of feedback analysis, before anything is confirmed', async () => {
      stored = {
        ...stored,
        feedback_analysis: {
          enabled: true,
          schedule: { interval: '1h' },
          signal_time_range: { type: 'relative', from: 'now-1d' },
        },
      };

      const light = await create().dryRun({ ...params, body: { budget: 'light' } });
      const normal = await create().dryRun({ ...params, body: { budget: 'normal' } });

      expect(light.blocked_reason).toMatch(/signal time range/);
      expect(normal.blocked_reason).toBeUndefined();
    });

    it('needs a tier', async () => {
      await expect(create().dryRun({ ...params, body: { budget: 'custom' } })).rejects.toThrow(
        RunSettingsValidationError
      );
    });
  });

  describe('what the caller may read of the workflows', () => {
    it('leaves the other workflows out of the response when the caller cannot read workflows', async () => {
      const settings = await create().get({
        ...params,
        access: { read: false, readManaged: true },
      });

      expect(settings.workflows.map(({ owner }) => owner)).not.toContain('custom');
      expect(settings.workflows).toHaveLength(5);
    });

    it('shows managed workflows as on unless paused when the caller cannot read them', async () => {
      workflowsManagement.getWorkflow.mockImplementation(async () => ({
        name: 'x',
        enabled: false,
        valid: true,
      }));

      const settings = await create().get({
        ...params,
        access: { read: false, readManaged: false },
      });

      expect(settings.workflows).toHaveLength(5);
      expect(settings.workflows.every(({ enabled, valid }) => enabled && valid)).toBe(true);
    });

    it('still pauses a custom workflow, and snapshots a managed one disabled outside the page as off, for a caller without read privileges', async () => {
      const enabledById = new Map<string, boolean>([
        [managedWorkflowIdFor('dreaming', 'support', SPACE), true],
        [managedWorkflowIdFor('transcript_dreaming', 'support', SPACE), false],
        [managedWorkflowIdFor('relationships', 'support', SPACE), true],
        [managedWorkflowIdFor('tidy_up', 'support', SPACE), true],
        [managedWorkflowIdFor('feedback_analysis', 'support', SPACE), true],
        ['custom-1', true],
      ]);
      workflowsManagement.getWorkflow.mockImplementation(async (workflowId: string) => ({
        name: workflowId,
        enabled: enabledById.get(workflowId) ?? true,
        valid: true,
        definition: { triggers: [{ type: 'scheduled', with: { every: '60m' } }] },
      }));
      workflowsManagement.updateWorkflow.mockImplementation(
        async (workflowId: string, update: { enabled: boolean }) => {
          enabledById.set(workflowId, update.enabled);
        }
      );

      await create().pause({
        ...params,
        userName: 'ana',
        access: { read: false, readManaged: false },
      });

      expect(enabledById.get('custom-1')).toBe(false);
      expect(stored.run_automations?.snapshot).toMatchObject({
        'custom-1': true,
        [managedWorkflowIdFor('transcript_dreaming', 'support', SPACE)]: false,
        [managedWorkflowIdFor('dreaming', 'support', SPACE)]: true,
      });

      await create().resume({
        ...params,
        userName: 'ben',
        access: { read: false, readManaged: false },
      });

      expect(enabledById.get('custom-1')).toBe(true);
      expect(enabledById.get(managedWorkflowIdFor('transcript_dreaming', 'support', SPACE))).toBe(
        false
      );
    });

    it('records different users for pause and resume', async () => {
      const paused = await create().pause({ ...params, userName: 'ana' });
      const resumed = await create().resume({ ...params, userName: 'ben' });

      expect(paused.pause.paused_by).toBe('ana');
      expect(resumed.pause).toMatchObject({ paused_by: 'ana', resumed_by: 'ben' });
    });
  });

  describe('pause and resume', () => {
    const idOf = (kind: Parameters<typeof managedWorkflowIdFor>[0]) =>
      managedWorkflowIdFor(kind, 'support', SPACE);
    /** Which workflows are enabled, by id; the mocked workflows read it. */
    let enabledById: Map<string, boolean>;
    const disabledIds = () =>
      workflowsManagement.updateWorkflow.mock.calls
        .filter(([, update]) => update.enabled === false)
        .map(([id]) => id);
    const enabledIds = () =>
      workflowsManagement.updateWorkflow.mock.calls
        .filter(([, update]) => update.enabled === true)
        .map(([id]) => id);

    beforeEach(() => {
      enabledById = new Map([
        [idOf('dreaming'), true],
        [idOf('transcript_dreaming'), true],
        [idOf('relationships'), true],
        [idOf('tidy_up'), false],
        [idOf('feedback_analysis'), true],
        ['custom-1', true],
      ]);
      workflowsManagement.getWorkflow.mockImplementation(async (workflowId: string) => ({
        name: workflowId,
        enabled: enabledById.get(workflowId) ?? true,
        valid: workflowId !== 'broken',
        definition: { triggers: [{ type: 'scheduled', with: { every: '60m' } }] },
      }));
      workflowsManagement.updateWorkflow.mockImplementation(
        async (workflowId: string, update: { enabled: boolean }) => {
          enabledById.set(workflowId, update.enabled);
        }
      );
    });

    it('snapshots what is on, records who paused and when, and disables every automation that is on', async () => {
      const { pause } = await create().pause({ ...params, userName: 'ana' });

      expect(pause).toMatchObject({ paused: true, paused_by: 'ana' });
      expect(pause.paused_at).toEqual(expect.any(String));
      expect(stored.run_automations?.snapshot).toEqual({
        [idOf('dreaming')]: true,
        [idOf('transcript_dreaming')]: true,
        [idOf('relationships')]: true,
        [idOf('tidy_up')]: false,
        [idOf('feedback_analysis')]: true,
        'custom-1': true,
      });
      expect(disabledIds().sort()).toEqual(
        [
          idOf('dreaming'),
          idOf('transcript_dreaming'),
          idOf('relationships'),
          idOf('feedback_analysis'),
          'custom-1',
        ].sort()
      );
    });

    it('keeps a pause that came in while the workflows were being enabled, and records them as on for its resume', async () => {
      await create().pause({ ...params, userName: 'ana' });
      workflowsManagement.updateWorkflow.mockClear();
      let pausedAgain = false;
      workflowsManagement.updateWorkflow.mockImplementation(
        async (workflowId: string, update: { enabled: boolean }) => {
          enabledById.set(workflowId, update.enabled);
          if (update.enabled && !pausedAgain) {
            pausedAgain = true;
            // Another request pauses now, and snapshots every workflow as it stands: off.
            stored = {
              ...stored,
              run_automations: {
                ...stored.run_automations,
                paused: true,
                snapshot: Object.fromEntries([...enabledById.keys()].map((id) => [id, false])),
              },
            };
          }
        }
      );

      const { pause } = await create().resume({ ...params, userName: 'ben' });

      expect(pause.paused).toBe(true);
      expect(enabledById.get(idOf('dreaming'))).toBe(false);
      expect(stored.run_automations?.snapshot?.[idOf('dreaming')]).toBe(true);
      expect(stored.run_automations?.snapshot?.[idOf('tidy_up')]).toBe(false);
    });

    it('does not hold the workflows again when a newer resume has already taken the pause away', async () => {
      await create().pause({ ...params, userName: 'ana' });
      workflowsManagement.updateWorkflow.mockClear();
      let intervened = false;
      aiIndexService.get.mockImplementation(async () => {
        const read = stored;
        if (enabledIds().length > 0 && !intervened) {
          intervened = true;
          // After this read, another request resumes the AI index.
          stored = { ...stored, run_automations: { ...stored.run_automations, paused: false } };
        }
        return read;
      });
      // The first enabling happens while a second pause is stored, which the read above sees.
      workflowsManagement.updateWorkflow.mockImplementation(
        async (workflowId: string, update: { enabled: boolean }) => {
          enabledById.set(workflowId, update.enabled);
          if (update.enabled && !intervened) {
            stored = {
              ...stored,
              run_automations: {
                ...stored.run_automations,
                paused: true,
                paused_at: '2030-01-01T00:00:00.000Z',
              },
            };
          }
        }
      );

      await create().resume({ ...params, userName: 'ben' });

      expect(stored.run_automations?.paused).toBe(false);
      expect(enabledById.get(idOf('dreaming'))).toBe(true);
    });

    it('never uninstalls, so the batch workflows stay as they are', async () => {
      await create().pause({ ...params, userName: 'ana' });

      expect(workflowsManagement.updateWorkflow).not.toHaveBeenCalledWith(
        expect.stringContaining('batch'),
        expect.anything(),
        expect.anything(),
        expect.anything()
      );
    });

    it('resumes exactly the automations that were on, as the caller, and records who resumed', async () => {
      await create().pause({ ...params, userName: 'ana' });
      workflowsManagement.updateWorkflow.mockClear();

      const {
        pause,
        status,
        paused_automations: pausedAutomations,
      } = await create().resume({
        ...params,
        userName: 'ben',
      });

      expect(pause).toMatchObject({ paused: false, paused_by: 'ana', resumed_by: 'ben' });
      // Tidy up was off before the pause, so it stays off and reads as paused from outside.
      expect(status).toBe('partly_paused');
      expect(pausedAutomations).toEqual([expect.objectContaining({ kind: 'tidy_up' })]);
      expect(stored.run_automations?.snapshot).toBeUndefined();
      expect(enabledIds()).not.toContain(idOf('tidy_up'));
      expect(enabledIds().sort()).toEqual(
        [
          idOf('dreaming'),
          idOf('transcript_dreaming'),
          idOf('relationships'),
          idOf('feedback_analysis'),
          'custom-1',
        ].sort()
      );
      for (const [, , , callRequest] of workflowsManagement.updateWorkflow.mock.calls) {
        expect(callRequest).toBe(request);
      }
    });

    it('enables an automation created while paused, which the snapshot records as on', async () => {
      stored = {
        ...stored,
        run_automations: {
          budget: 'normal',
          paused: true,
          snapshot: { 'custom-1': true, [idOf('dreaming')]: false },
        },
      };
      enabledById.set('custom-1', false);
      enabledById.set(idOf('dreaming'), false);

      await create().resume({ ...params, userName: 'ben' });

      expect(enabledIds()).toEqual(['custom-1']);
    });

    it('never enables an invalid workflow', async () => {
      stored = {
        ...stored,
        automations: [{ type: 'workflow', value: 'broken' }],
        run_automations: { paused: true, snapshot: { broken: true } },
      };
      enabledById.set('broken', false);

      await create().resume({ ...params, userName: 'ben' });

      expect(enabledIds()).not.toContain('broken');
    });

    it('resumes all: enables what was disabled outside the page, custom included', async () => {
      enabledById.set(idOf('transcript_dreaming'), false);
      enabledById.set('custom-1', false);

      const { status } = await create().resume({ ...params, userName: 'ben' });

      expect(status).toBe('active');
      expect(enabledIds().sort()).toEqual(
        [idOf('tidy_up'), idOf('transcript_dreaming'), 'custom-1'].sort()
      );
    });

    it('reports a workflow it could not change and keeps going', async () => {
      workflowsManagement.updateWorkflow.mockRejectedValueOnce(new Error('denied'));

      const { warnings } = await create().pause({ ...params, userName: 'ana' });

      expect(warnings).toEqual([expect.stringContaining('denied')]);
      expect(disabledIds().length).toBeGreaterThan(0);
    });

    it('disables what is still on when paused again, without replacing the snapshot', async () => {
      await create().pause({ ...params, userName: 'ana' });
      const { snapshot } = stored.run_automations!;
      enabledById.set('custom-1', true);
      workflowsManagement.updateWorkflow.mockClear();

      await create().pause({ ...params, userName: 'ben' });

      expect(disabledIds()).toEqual(['custom-1']);
      expect(stored.run_automations?.snapshot).toEqual(snapshot);
      expect(stored.run_automations?.paused_by).toBe('ana');
    });
  });

  describe('setWorkflowSchedule', () => {
    it('reschedules one managed automation through the schedule service', async () => {
      await create().setWorkflowSchedule({
        ...params,
        workflowId: managedWorkflowIdFor('transcript_dreaming', 'support', SPACE),
        interval: '6h',
      });

      expect(dreamingSchedule.reconcile).toHaveBeenCalledWith(
        expect.objectContaining({
          intervalOverrides: { transcript_dreaming: '6h' },
          onlyKinds: ['transcript_dreaming'],
        })
      );
      expect(aiIndexService.updateRunSettings).not.toHaveBeenCalled();
    });

    it('reschedules feedback analysis through its own schedule service', async () => {
      await create().setWorkflowSchedule({
        ...params,
        workflowId: managedWorkflowIdFor('feedback_analysis', 'support', SPACE),
        interval: '7d',
      });

      expect(feedbackSchedule.reconcile).toHaveBeenCalledWith(
        expect.objectContaining({ intervalOverride: '7d' })
      );
    });

    it('rewrites the scheduled trigger of a custom workflow', async () => {
      await create().setWorkflowSchedule({ ...params, workflowId: 'custom-1', interval: '2h' });

      const [, update] = workflowsManagement.updateWorkflow.mock.calls[0];
      expect(update.yaml).toContain('every: 2h');
      expect(dreamingSchedule.reconcile).not.toHaveBeenCalled();
    });

    it('refuses a workflow that is not an automation of the index, or a managed one not installed', async () => {
      await expect(
        create().setWorkflowSchedule({ ...params, workflowId: 'someone-elses', interval: '2h' })
      ).rejects.toThrow(RunSettingsWorkflowNotFoundError);

      installedManaged.delete(managedWorkflowIdFor('relationships', 'support', SPACE));
      await expect(
        create().setWorkflowSchedule({
          ...params,
          workflowId: managedWorkflowIdFor('relationships', 'support', SPACE),
          interval: '2h',
        })
      ).rejects.toThrow(RunSettingsWorkflowNotFoundError);
    });

    it('refuses a feedback analysis interval its signal window does not cover', async () => {
      stored = {
        ...stored,
        feedback_analysis: {
          enabled: true,
          schedule: { interval: '1h' },
          signal_time_range: { type: 'relative', from: 'now-1d' },
        },
      };

      await expect(
        create().setWorkflowSchedule({
          ...params,
          workflowId: managedWorkflowIdFor('feedback_analysis', 'support', SPACE),
          interval: '7d',
        })
      ).rejects.toThrow(RunSettingsValidationError);
      expect(feedbackSchedule.reconcile).not.toHaveBeenCalled();
    });

    it('refuses an interval below the floor and a workflow without a schedule', async () => {
      await expect(
        create().setWorkflowSchedule({ ...params, workflowId: 'custom-1', interval: '5m' })
      ).rejects.toThrow(RunSettingsValidationError);

      workflowsManagement.getWorkflow.mockResolvedValue({
        name: 'Manual',
        enabled: true,
        yaml: 'name: x\ntriggers:\n  - type: manual\n',
      });
      await expect(
        create().setWorkflowSchedule({ ...params, workflowId: 'custom-1', interval: '2h' })
      ).rejects.toThrow(RunSettingsValidationError);
    });
  });
});
