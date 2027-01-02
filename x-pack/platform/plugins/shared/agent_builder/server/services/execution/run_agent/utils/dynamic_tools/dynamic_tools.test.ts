/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DynamicToolDefinition } from '@kbn/agent-builder-common';
import type { ToolManager } from '@kbn/agent-builder-server/runner';
import {
  attachmentEventFixture,
  skillLoadedEventFixture,
} from '../../../../../test_utils/timeline';
import { AttachmentDynamicTools } from './attachment_dynamic_tools';
import { SkillDynamicTools } from './skill_dynamic_tools';
import { DynamicTools, type DynamicToolsOptions } from './dynamic_tools';

// The sources are the class's own: it creates one of each.
jest.mock('./attachment_dynamic_tools', () => ({ AttachmentDynamicTools: jest.fn() }));
jest.mock('./skill_dynamic_tools', () => ({ SkillDynamicTools: jest.fn() }));

const AttachmentDynamicToolsMock = jest.mocked(AttachmentDynamicTools);
const SkillDynamicToolsMock = jest.mocked(SkillDynamicTools);

const definition = (toolId: string): DynamicToolDefinition => ({
  tool_id: toolId,
  description: toolId,
  parameters: { type: 'object', properties: {} },
});

/** The run's options: only their identity matters here, the sources are mocked. */
const createOptions = (): DynamicToolsOptions =>
  ({
    attachmentStateManager: { name: 'attachmentStateManager' },
    attachmentsService: { name: 'attachmentsService' },
    formatContext: { spaceId: 'default' },
    toolProvider: { name: 'toolProvider' },
    isNativeTool: jest.fn(),
    skillsService: { name: 'skillsService' },
    skillsStore: { name: 'skillsStore' },
    request: { name: 'request' },
    logger: { name: 'logger' },
  }) as unknown as DynamicToolsOptions;

const setup = ({ restoredSkillIds }: { restoredSkillIds?: string[] } = {}) => {
  const attachments: jest.Mocked<
    Pick<AttachmentDynamicTools, 'prepare' | 'get' | 'unannouncedDefinitions' | 'sync'>
  > = {
    prepare: jest.fn().mockResolvedValue(undefined),
    get: jest.fn(),
    unannouncedDefinitions: jest.fn().mockResolvedValue([]),
    sync: jest.fn().mockResolvedValue(undefined),
  };
  const skills: jest.Mocked<
    Pick<SkillDynamicTools, 'prepare' | 'get' | 'restore' | 'loadedSkillIds' | 'sync'>
  > = {
    prepare: jest.fn().mockResolvedValue(undefined),
    get: jest.fn(),
    restore: jest.fn().mockResolvedValue(undefined),
    loadedSkillIds: jest.fn().mockReturnValue([]),
    sync: jest.fn().mockResolvedValue(undefined),
  };
  // only the public methods: the classes' private state is theirs
  AttachmentDynamicToolsMock.mockImplementation(
    () => attachments as Partial<AttachmentDynamicTools> as AttachmentDynamicTools
  );
  SkillDynamicToolsMock.mockImplementation(
    () => skills as Partial<SkillDynamicTools> as SkillDynamicTools
  );
  const toolManager = {} as ToolManager;
  const options = createOptions();
  return {
    attachments,
    skills,
    toolManager,
    options,
    dynamicTools: new DynamicTools({ ...options, restoredSkillIds }),
  };
};

beforeEach(() => {
  jest.clearAllMocks();
});

const attachmentEvent = attachmentEventFixture({ id: 'att' });
const otherAttachmentEvent = attachmentEventFixture({ id: 'att-2', attachmentId: 'a2' });
const skillEvent = skillLoadedEventFixture({ id: 'skill', toolCallId: 'c1' });

describe('DynamicTools', () => {
  describe('prepare', () => {
    it('gives each source its own events, in their order', async () => {
      const { attachments, skills, dynamicTools } = setup();

      await dynamicTools.prepare([attachmentEvent, skillEvent, otherAttachmentEvent]);

      expect(attachments.prepare).toHaveBeenCalledWith([attachmentEvent, otherAttachmentEvent]);
      expect(skills.prepare).toHaveBeenCalledWith([skillEvent]);
    });

    it('prepares a source that has no event too: its earlier definitions are its to keep or drop', async () => {
      const { attachments, skills, dynamicTools } = setup();

      await dynamicTools.prepare([]);

      expect(attachments.prepare).toHaveBeenCalledWith([]);
      expect(skills.prepare).toHaveBeenCalledWith([]);
    });

    it('resolves once both sources have', async () => {
      const { attachments, skills, dynamicTools } = setup();
      const order: string[] = [];
      attachments.prepare.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        order.push('attachments');
      });
      skills.prepare.mockImplementation(async () => {
        order.push('skills');
      });

      await dynamicTools.prepare([attachmentEvent, skillEvent]);

      // started together: the slower source does not hold the other back
      expect(order).toEqual(['skills', 'attachments']);
    });
  });

  describe('get', () => {
    it('reads the definitions of an event from the source the event belongs to', () => {
      const { attachments, skills, dynamicTools } = setup();
      attachments.get.mockReturnValue([definition('attachment.tool')]);
      skills.get.mockReturnValue([definition('skill.tool')]);

      expect(dynamicTools.get(attachmentEvent)).toEqual([definition('attachment.tool')]);
      expect(dynamicTools.get(skillEvent)).toEqual([definition('skill.tool')]);
      expect(attachments.get).toHaveBeenCalledTimes(1);
      expect(attachments.get).toHaveBeenCalledWith(attachmentEvent);
      expect(skills.get).toHaveBeenCalledTimes(1);
      expect(skills.get).toHaveBeenCalledWith(skillEvent);
    });

    it('is undefined for an event that carries no definitions', () => {
      const { dynamicTools } = setup();

      expect(dynamicTools.get(attachmentEvent)).toBeUndefined();
      expect(dynamicTools.get(skillEvent)).toBeUndefined();
    });
  });

  describe('sync', () => {
    it('syncs the skills, then the attachments: the last one wins a tool id both provide', async () => {
      const { attachments, skills, toolManager, dynamicTools } = setup();

      await dynamicTools.sync(toolManager);

      expect(skills.sync).toHaveBeenCalledWith(toolManager);
      expect(attachments.sync).toHaveBeenCalledWith(toolManager);
      expect(skills.sync.mock.invocationCallOrder[0]).toBeLessThan(
        attachments.sync.mock.invocationCallOrder[0]
      );
    });

    it('waits for the skills before syncing the attachments', async () => {
      const { attachments, skills, toolManager, dynamicTools } = setup();
      const order: string[] = [];
      skills.sync.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        order.push('skills');
      });
      attachments.sync.mockImplementation(async () => {
        order.push('attachments');
      });

      await dynamicTools.sync(toolManager);

      expect(order).toEqual(['skills', 'attachments']);
    });
  });

  describe('announce', () => {
    it('prepares, then syncs, the skills when a tool batch loaded one', async () => {
      const { attachments, skills, toolManager, dynamicTools } = setup();

      await dynamicTools.announce([skillEvent], toolManager);

      expect(skills.prepare).toHaveBeenCalledWith([skillEvent]);
      expect(skills.sync).toHaveBeenCalledWith(toolManager);
      expect(skills.prepare.mock.invocationCallOrder[0]).toBeLessThan(
        skills.sync.mock.invocationCallOrder[0]
      );
      // no attachment changed: there is no attachment event to prepare
      expect(attachments.prepare).toHaveBeenCalledWith([]);
    });

    it('syncs the attachments after the skills when only a skill was loaded', async () => {
      const { attachments, skills, toolManager, dynamicTools } = setup();

      await dynamicTools.announce([skillEvent], toolManager);

      // syncing the skills registers their tools last: the attachments are synced again so their
      // tool still wins an id both provide
      expect(attachments.sync).toHaveBeenCalledWith(toolManager);
      expect(skills.sync.mock.invocationCallOrder[0]).toBeLessThan(
        attachments.sync.mock.invocationCallOrder[0]
      );
    });

    it('prepares the attachments, then syncs the skills and the attachments, when only an attachment changed', async () => {
      const { attachments, skills, toolManager, dynamicTools } = setup();

      await dynamicTools.announce([attachmentEvent], toolManager);

      expect(attachments.prepare).toHaveBeenCalledWith([attachmentEvent]);
      expect(attachments.sync).toHaveBeenCalledWith(toolManager);
      expect(attachments.prepare.mock.invocationCallOrder[0]).toBeLessThan(
        attachments.sync.mock.invocationCallOrder[0]
      );
      // no skill was loaded: there is no skill event to prepare
      expect(skills.prepare).toHaveBeenCalledWith([]);
      // every sync is the whole sync, in the one order: the skills, then the attachments
      expect(skills.sync).toHaveBeenCalledWith(toolManager);
      expect(skills.sync.mock.invocationCallOrder[0]).toBeLessThan(
        attachments.sync.mock.invocationCallOrder[0]
      );
    });

    it('restores the skills a compaction summary lists before syncing, when only an attachment changed', async () => {
      const { skills, toolManager, dynamicTools } = setup({ restoredSkillIds: ['skill-1'] });

      await dynamicTools.announce([attachmentEvent], toolManager);

      expect(skills.restore).toHaveBeenCalledWith(['skill-1']);
      expect(skills.restore.mock.invocationCallOrder[0]).toBeLessThan(
        skills.sync.mock.invocationCallOrder[0]
      );
    });

    it('syncs the skills before the attachments when a batch produced events of both', async () => {
      const { attachments, skills, toolManager, dynamicTools } = setup();

      await dynamicTools.announce([attachmentEvent, skillEvent], toolManager);

      expect(attachments.prepare).toHaveBeenCalledWith([attachmentEvent]);
      expect(skills.prepare).toHaveBeenCalledWith([skillEvent]);
      expect(skills.sync.mock.invocationCallOrder[0]).toBeLessThan(
        attachments.sync.mock.invocationCallOrder[0]
      );
    });

    it('does nothing without events', async () => {
      const { attachments, skills, toolManager, dynamicTools } = setup();

      await dynamicTools.announce([], toolManager);

      expect(attachments.prepare).not.toHaveBeenCalled();
      expect(attachments.sync).not.toHaveBeenCalled();
      expect(skills.prepare).not.toHaveBeenCalled();
      expect(skills.sync).not.toHaveBeenCalled();
    });
  });

  describe('unannouncedDefinitions', () => {
    it('asks the attachments, with the attachment events only', async () => {
      const { attachments, dynamicTools } = setup();
      attachments.unannouncedDefinitions.mockResolvedValue([definition('legacy.tool')]);

      const definitions = await dynamicTools.unannouncedDefinitions([attachmentEvent, skillEvent]);

      expect(definitions).toEqual([definition('legacy.tool')]);
      expect(attachments.unannouncedDefinitions).toHaveBeenCalledWith([attachmentEvent]);
    });
  });

  describe('the skills a compaction summary lists', () => {
    it('are restored by the first prepare, before the skill events are prepared', async () => {
      const { skills, dynamicTools } = setup({ restoredSkillIds: ['skill-1', 'skill-2'] });
      const order: string[] = [];
      skills.restore.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        order.push('restore');
      });
      skills.prepare.mockImplementation(async () => {
        order.push('prepare');
      });

      await dynamicTools.prepare([skillEvent]);

      expect(skills.restore).toHaveBeenCalledWith(['skill-1', 'skill-2']);
      expect(order).toEqual(['restore', 'prepare']);
    });

    it('do not hold back the attachments: their events are prepared meanwhile', async () => {
      const { attachments, skills, dynamicTools } = setup({ restoredSkillIds: ['skill-1'] });
      const order: string[] = [];
      skills.restore.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        order.push('restore');
      });
      attachments.prepare.mockImplementation(async () => {
        order.push('attachments');
      });

      await dynamicTools.prepare([attachmentEvent]);

      expect(order).toEqual(['attachments', 'restore']);
    });

    it('are restored once: a later prepare only prepares', async () => {
      const { skills, dynamicTools } = setup({ restoredSkillIds: ['skill-1'] });

      await dynamicTools.prepare([]);
      await dynamicTools.prepare([skillEvent]);

      expect(skills.restore).toHaveBeenCalledTimes(1);
      expect(skills.prepare).toHaveBeenCalledTimes(2);
    });

    it('are restored before a tool batch is announced, when nothing was prepared yet', async () => {
      const { skills, toolManager, dynamicTools } = setup({ restoredSkillIds: ['skill-1'] });

      await dynamicTools.announce([skillEvent], toolManager);

      expect(skills.restore).toHaveBeenCalledWith(['skill-1']);
      expect(skills.restore.mock.invocationCallOrder[0]).toBeLessThan(
        skills.sync.mock.invocationCallOrder[0]
      );
    });

    it('restore nothing when no summary lists a skill', async () => {
      const { skills, dynamicTools } = setup();

      await dynamicTools.prepare([skillEvent]);

      expect(skills.restore).not.toHaveBeenCalled();
      expect(skills.prepare).toHaveBeenCalledWith([skillEvent]);
    });

    it('lists the loaded skills for the next summary', () => {
      const { skills, dynamicTools } = setup();
      skills.loadedSkillIds.mockReturnValue(['skill-1']);

      expect(dynamicTools.loadedSkillIds()).toEqual(['skill-1']);
    });
  });
});

describe('DynamicTools sources', () => {
  it('creates one source for the attachments and one for the skills, each with its own options', () => {
    const { options } = setup({ restoredSkillIds: ['skill-1'] });

    expect(AttachmentDynamicToolsMock).toHaveBeenCalledTimes(1);
    expect(AttachmentDynamicToolsMock).toHaveBeenCalledWith({
      attachmentStateManager: options.attachmentStateManager,
      attachmentsService: options.attachmentsService,
      formatContext: options.formatContext,
      toolProvider: options.toolProvider,
      isNativeTool: options.isNativeTool,
      logger: options.logger,
    });
    expect(SkillDynamicToolsMock).toHaveBeenCalledTimes(1);
    expect(SkillDynamicToolsMock).toHaveBeenCalledWith({
      skillsService: options.skillsService,
      skillsStore: options.skillsStore,
      toolProvider: options.toolProvider,
      isNativeTool: options.isNativeTool,
      request: options.request,
      logger: options.logger,
    });
  });
});
