/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { AiIndexChangeNotifier } from '../ai_indices/changes';
import { createPausedAutomationsChangeHandler } from './paused_automations_change_handler';
import { createPausedSnapshotRecorder, holdNewAutomationsWhilePaused } from './paused_snapshot';
import { SPACE, aiIndexOf } from './test_helpers';

const request = httpServerMock.createKibanaRequest();

const canUpdateWorkflows = jest.fn();

describe('paused snapshot', () => {
  let stored: ReturnType<typeof aiIndexOf>;
  const aiIndexService = {
    get: jest.fn(async () => stored),
    updateRunSettings: jest.fn(
      async (_id: string, _space: string, update: (a: typeof stored) => any) => {
        const patch = update(stored);
        if (patch) {
          stored = { ...stored, ...patch };
        }
        return stored;
      }
    ),
  };
  const workflowsManagement = { updateWorkflow: jest.fn().mockResolvedValue(undefined) };

  beforeEach(() => {
    jest.clearAllMocks();
    canUpdateWorkflows.mockResolvedValue(true);
    stored = aiIndexOf({ run_automations: { paused: true, snapshot: { old: false } } });
  });

  it('records workflows created while paused as on, next to what is already recorded', async () => {
    await createPausedSnapshotRecorder(() => aiIndexService)({
      aiIndexId: 'support',
      spaceId: SPACE,
      workflowIds: ['wf-new'],
    });

    expect(stored.run_automations?.snapshot).toEqual({ old: false, 'wf-new': true });
  });

  it('records nothing for an AI index that is not paused', async () => {
    stored = aiIndexOf({ run_automations: { budget: 'normal' } });

    await createPausedSnapshotRecorder(() => aiIndexService)({
      aiIndexId: 'support',
      spaceId: SPACE,
      workflowIds: ['wf-new'],
    });

    expect(stored.run_automations).toEqual({ budget: 'normal' });
  });

  it('disables a new automation while paused, as the caller, and records it', async () => {
    const held = await holdNewAutomationsWhilePaused({
      aiIndexService,
      workflowsManagement,
      aiIndexId: 'support',
      spaceId: SPACE,
      workflowIds: ['wf-new'],
      request,
    });

    expect(held).toEqual(['wf-new']);
    expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
      'wf-new',
      { enabled: false },
      SPACE,
      request
    );
    expect(stored.run_automations?.snapshot?.['wf-new']).toBe(true);
  });

  it('keeps an attached automation that was already disabled off, and records it as off', async () => {
    const getWorkflow = jest
      .fn()
      .mockImplementation(async (id: string) => ({ enabled: id !== 'wf-off' }));

    await holdNewAutomationsWhilePaused({
      aiIndexService,
      workflowsManagement: { ...workflowsManagement, getWorkflow },
      aiIndexId: 'support',
      spaceId: SPACE,
      workflowIds: ['wf-off', 'wf-on'],
      request,
    });

    expect(workflowsManagement.updateWorkflow).toHaveBeenCalledTimes(1);
    expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
      'wf-on',
      { enabled: false },
      SPACE,
      request
    );
    expect(stored.run_automations?.snapshot).toEqual({
      old: false,
      'wf-off': false,
      'wf-on': true,
    });
  });

  it('leaves a new automation enabled when the AI index is not paused', async () => {
    stored = aiIndexOf();

    expect(
      await holdNewAutomationsWhilePaused({
        aiIndexService,
        workflowsManagement,
        aiIndexId: 'support',
        spaceId: SPACE,
        workflowIds: ['wf-new'],
        request,
      })
    ).toEqual([]);
    expect(workflowsManagement.updateWorkflow).not.toHaveBeenCalled();
  });

  describe('the change handler', () => {
    const notifier = new AiIndexChangeNotifier(loggingSystemMock.createLogger());
    notifier.register(
      createPausedAutomationsChangeHandler({
        getAiIndexService: () => aiIndexService,
        getWorkflowsManagement: async () => workflowsManagement,
        canUpdateWorkflows,
      })
    );

    it('holds the automations a save attaches while paused, not the ones already attached', async () => {
      const previous = aiIndexOf({ automations: [{ type: 'workflow', value: 'wf-old' }] });
      stored = aiIndexOf({
        run_automations: { paused: true },
        automations: [
          { type: 'workflow', value: 'wf-old' },
          { type: 'workflow', value: 'wf-new' },
        ],
      });

      await notifier.notify({
        aiIndexId: 'support',
        spaceId: SPACE,
        request,
        previous,
        current: stored,
      });

      expect(workflowsManagement.updateWorkflow).toHaveBeenCalledTimes(1);
      expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
        'wf-new',
        { enabled: false },
        SPACE,
        request
      );
    });

    it('leaves a new automation enabled, and records nothing, when the caller may not update workflows', async () => {
      canUpdateWorkflows.mockResolvedValue(false);
      const previous = aiIndexOf();
      stored = aiIndexOf({
        run_automations: { paused: true },
        automations: [{ type: 'workflow', value: 'wf-new' }],
      });

      await notifier.notify({
        aiIndexId: 'support',
        spaceId: SPACE,
        request,
        previous,
        current: stored,
      });

      expect(canUpdateWorkflows).toHaveBeenCalledWith(request, SPACE);
      expect(workflowsManagement.updateWorkflow).not.toHaveBeenCalled();
      expect(stored.run_automations?.snapshot).toBeUndefined();
    });

    it('does not look at the privilege while the AI index is not paused', async () => {
      stored = aiIndexOf({ automations: [{ type: 'workflow', value: 'wf-new' }] });

      await notifier.notify({
        aiIndexId: 'support',
        spaceId: SPACE,
        request,
        previous: aiIndexOf(),
        current: stored,
      });

      expect(canUpdateWorkflows).not.toHaveBeenCalled();
    });
  });
});
