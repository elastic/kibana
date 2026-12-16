/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import type { SkillLoadedEvent } from '@kbn/agent-builder-common';
import { TimelineEventType, ToolOrigin, ToolType } from '@kbn/agent-builder-common';
import { contextEngineMemoryTools } from '@kbn/agent-builder-common/tools';
import type { ExecutableTool } from '@kbn/agent-builder-server';
import type { InternalSkillDefinition } from '@kbn/agent-builder-server/skills';
import { createMockedInternalSkill, createToolProviderMock } from '../../../../../test_utils';
import { SkillDynamicTools } from './skill_dynamic_tools';

const request = {} as any;

const createExecutableTool = (id: string, description = `tool-${id}`): ExecutableTool =>
  ({
    id,
    type: ToolType.builtin,
    description,
    tags: [],
    readonly: false,
    configuration: {},
    getSchema: () => z.object({ name: z.string() }),
    execute: jest.fn(),
  }) as unknown as ExecutableTool;

/** An inline tool as a skill declares it; `convertSkillTool` turns it into an executable tool. */
const inlineTool = (id: string, description = `inline-${id}`) => ({ id, description }) as any;

const createSkill = (
  id: string,
  {
    inline,
    registry = [],
  }: { inline?: Array<ReturnType<typeof inlineTool>>; registry?: string[] } = {}
): InternalSkillDefinition =>
  createMockedInternalSkill({
    id,
    name: id,
    getRegistryTools: () => registry,
    ...(inline ? { getInlineTools: () => inline } : {}),
  });

let eventCount = 0;

const loadedEvent = (skillId: string, toolCallId = `call-${++eventCount}`): SkillLoadedEvent =>
  ({
    id: `skill_loaded-${skillId}-${toolCallId}`,
    type: TimelineEventType.skillLoaded,
    created_at: '2026-01-01T00:00:00.000Z',
    actor: { type: 'agent', id: 'agent' },
    data: { skill_id: skillId, tool_call_id: toolCallId },
  }) as unknown as SkillLoadedEvent;

const createToolManager = () => ({
  syncDynamicTools: jest.fn(),
});

describe('SkillDynamicTools', () => {
  /**
   * `skills` is what the skills service knows, `selected` the ids the agent is configured with
   * (all of them by default), `registryTools` what the tool provider lists.
   */
  const setup = ({
    skills = [],
    selected,
    registryTools = [],
    logger,
  }: {
    skills?: InternalSkillDefinition[];
    selected?: string[];
    registryTools?: ExecutableTool[];
    logger?: { warn: jest.Mock };
  } = {}) => {
    const byId = new Map(skills.map((skill) => [skill.id, skill]));
    const selectedIds = new Set(selected ?? byId.keys());
    const skillsService = {
      get: jest.fn(async (id: string) => byId.get(id)),
      bulkGet: jest.fn(
        async (ids: string[]) =>
          new Map(
            ids
              .filter((id) => byId.has(id))
              .map((id): [string, InternalSkillDefinition] => [id, byId.get(id)!])
          )
      ),
      convertSkillTool: jest.fn((tool: { id: string; description: string }) =>
        createExecutableTool(tool.id, tool.description)
      ),
    };
    const skillsStore = { has: jest.fn((id: string) => selectedIds.has(id)) };
    const toolProvider = createToolProviderMock();
    toolProvider.list.mockResolvedValue(registryTools as any);
    const dynamicTools = new SkillDynamicTools({
      skillsService: skillsService as any,
      skillsStore: skillsStore as any,
      toolProvider,
      isNativeTool: () => false,
      request,
      logger: logger as any,
    });
    return {
      dynamicTools,
      skillsService,
      skillsStore,
      toolProvider,
      toolManager: createToolManager(),
    };
  };

  const toolIds = (definitions: Array<{ tool_id: string }> | undefined) =>
    definitions?.map((definition) => definition.tool_id);

  describe('definitions', () => {
    it('renders the inline tools of a loaded skill, then its registry tools', async () => {
      const { dynamicTools } = setup({
        skills: [
          createSkill('skill-a', {
            inline: [inlineTool('inline.tool', 'an inline tool')],
            registry: ['registry.tool'],
          }),
        ],
        registryTools: [createExecutableTool('registry.tool', 'a registry tool')],
      });
      const event = loadedEvent('skill-a');

      await dynamicTools.prepare([event]);

      expect(dynamicTools.get(event)).toEqual([
        {
          tool_id: 'inline.tool',
          description: 'an inline tool',
          parameters: expect.objectContaining({ type: 'object' }),
        },
        {
          tool_id: 'registry.tool',
          description: 'a registry tool',
          parameters: expect.objectContaining({ type: 'object' }),
        },
      ]);
    });

    it('picks only the registry tools the skill declares', async () => {
      const { dynamicTools } = setup({
        skills: [createSkill('skill-a', { registry: ['registry.tool'] })],
        registryTools: [createExecutableTool('registry.tool'), createExecutableTool('other.tool')],
      });
      const event = loadedEvent('skill-a');

      await dynamicTools.prepare([event]);

      expect(toolIds(dynamicTools.get(event))).toEqual(['registry.tool']);
    });

    it('leaves out a declared tool the registry does not have', async () => {
      const { dynamicTools } = setup({
        skills: [createSkill('skill-a', { registry: ['registry.tool', 'missing.tool'] })],
        registryTools: [createExecutableTool('registry.tool')],
      });
      const event = loadedEvent('skill-a');

      await dynamicTools.prepare([event]);

      expect(toolIds(dynamicTools.get(event))).toEqual(['registry.tool']);
    });

    it("leaves out the Context Engine's registry memory tools, which are for MCP clients only", async () => {
      const memoryToolIds = Object.values(contextEngineMemoryTools);
      const { dynamicTools } = setup({
        skills: [createSkill('skill-a', { registry: ['registry.tool', ...memoryToolIds] })],
        registryTools: [
          createExecutableTool('registry.tool'),
          ...memoryToolIds.map((id) => createExecutableTool(id)),
        ],
      });
      const event = loadedEvent('skill-a');

      await dynamicTools.prepare([event]);

      expect(toolIds(dynamicTools.get(event))).toEqual(['registry.tool']);
    });

    it('carries no definitions for a skill without tools', async () => {
      const { dynamicTools } = setup({ skills: [createSkill('skill-a')] });
      const event = loadedEvent('skill-a');

      await dynamicTools.prepare([event]);

      expect(dynamicTools.get(event)).toBeUndefined();
    });

    it('carries no definitions for a deleted skill', async () => {
      const { dynamicTools } = setup({
        skills: [],
        registryTools: [createExecutableTool('registry.tool')],
      });
      const event = loadedEvent('skill-a');

      await dynamicTools.prepare([event]);

      expect(dynamicTools.get(event)).toBeUndefined();
    });

    it('carries no definitions for a skill the agent no longer selects', async () => {
      const { dynamicTools } = setup({
        skills: [createSkill('skill-a', { inline: [inlineTool('inline.tool')] })],
        selected: [],
      });
      const event = loadedEvent('skill-a');

      await dynamicTools.prepare([event]);

      expect(dynamicTools.get(event)).toBeUndefined();
    });

    it('carries no definitions for an event that was not prepared', () => {
      const { dynamicTools } = setup({
        skills: [createSkill('skill-a', { inline: [inlineTool('inline.tool')] })],
      });

      expect(dynamicTools.get(loadedEvent('skill-a'))).toBeUndefined();
    });

    it('leaves out a tool whose definition cannot be rendered, keeping the others', async () => {
      const logger = { warn: jest.fn() };
      const { dynamicTools, skillsService } = setup({
        skills: [
          createSkill('skill-a', {
            inline: [inlineTool('broken.tool'), inlineTool('inline.tool')],
          }),
        ],
        logger,
      });
      skillsService.convertSkillTool.mockImplementation((tool: { id: string }) =>
        tool.id === 'broken.tool'
          ? ({
              ...createExecutableTool(tool.id),
              getSchema: () => {
                throw new Error('no schema');
              },
            } as ExecutableTool)
          : createExecutableTool(tool.id)
      );
      const event = loadedEvent('skill-a');

      await dynamicTools.prepare([event]);

      expect(toolIds(dynamicTools.get(event))).toEqual(['inline.tool']);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('broken.tool'));
    });

    it('lists the registry once however many skills declare tools', async () => {
      const { dynamicTools, toolProvider } = setup({
        skills: [
          createSkill('skill-a', { registry: ['registry.tool'] }),
          createSkill('skill-b', { registry: ['other.tool'] }),
        ],
        registryTools: [createExecutableTool('registry.tool'), createExecutableTool('other.tool')],
      });

      await dynamicTools.prepare([loadedEvent('skill-a')]);
      await dynamicTools.prepare([loadedEvent('skill-b')]);

      expect(toolProvider.list).toHaveBeenCalledTimes(1);
      expect(toolProvider.list).toHaveBeenCalledWith({ request });
    });

    it('does not ask the registry for a skill that declares no registry tools', async () => {
      const { dynamicTools, toolProvider } = setup({
        skills: [createSkill('skill-a', { inline: [inlineTool('inline.tool')] })],
      });

      await dynamicTools.prepare([loadedEvent('skill-a')]);

      expect(toolProvider.list).not.toHaveBeenCalled();
    });
  });

  describe('ownership', () => {
    const sharing = () =>
      setup({
        skills: [
          createSkill('skill-a', { registry: ['shared.tool'] }),
          createSkill('skill-b', {
            inline: [inlineTool('inline.tool')],
            registry: ['shared.tool'],
          }),
        ],
        registryTools: [createExecutableTool('shared.tool')],
      });

    it('describes a tool two skills provide once, on the first event', async () => {
      const { dynamicTools } = sharing();
      const first = loadedEvent('skill-a');
      const second = loadedEvent('skill-b');

      await dynamicTools.prepare([first, second]);

      expect(toolIds(dynamicTools.get(first))).toEqual(['shared.tool']);
      expect(toolIds(dynamicTools.get(second))).toEqual(['inline.tool']);
    });

    it('carries no definitions on an event whose tools an earlier event all describes', async () => {
      const { dynamicTools } = sharing();
      const first = loadedEvent('skill-b');
      const second = loadedEvent('skill-a');

      await dynamicTools.prepare([first, second]);

      expect(toolIds(dynamicTools.get(first))).toEqual(['inline.tool', 'shared.tool']);
      expect(dynamicTools.get(second)).toBeUndefined();
    });

    it('describes the tools of a skill loaded twice on its first event only', async () => {
      const { dynamicTools } = setup({
        skills: [createSkill('skill-a', { inline: [inlineTool('inline.tool')] })],
      });
      const first = loadedEvent('skill-a');
      const second = loadedEvent('skill-a');

      await dynamicTools.prepare([first, second]);

      expect(toolIds(dynamicTools.get(first))).toEqual(['inline.tool']);
      expect(dynamicTools.get(second)).toBeUndefined();
    });

    it('keeps a tool on the event that described it first on later prepares', async () => {
      const { dynamicTools } = sharing();
      const first = loadedEvent('skill-a');
      const second = loadedEvent('skill-b');

      await dynamicTools.prepare([first]);
      await dynamicTools.prepare([second]);
      await dynamicTools.prepare([second, first]);

      expect(toolIds(dynamicTools.get(first))).toEqual(['shared.tool']);
      expect(toolIds(dynamicTools.get(second))).toEqual(['inline.tool']);
    });

    it('lets a later event describe the tool of an earlier skill that is gone', async () => {
      const { dynamicTools } = setup({
        skills: [createSkill('skill-b', { registry: ['shared.tool'] })],
        registryTools: [createExecutableTool('shared.tool')],
      });
      const first = loadedEvent('skill-a');
      const second = loadedEvent('skill-b');

      await dynamicTools.prepare([first, second]);

      expect(dynamicTools.get(first)).toBeUndefined();
      expect(toolIds(dynamicTools.get(second))).toEqual(['shared.tool']);
    });
  });

  describe('skill edits', () => {
    it('renders the current definitions of a skill edited since it was loaded', async () => {
      const event = loadedEvent('skill-a');
      const before = setup({
        skills: [
          createSkill('skill-a', { inline: [inlineTool('inline.tool', 'before the edit')] }),
        ],
      });
      await before.dynamicTools.prepare([event]);
      expect(before.dynamicTools.get(event)?.[0].description).toBe('before the edit');

      // the next run derives from the skill as it is then
      const after = setup({
        skills: [createSkill('skill-a', { inline: [inlineTool('inline.tool', 'after the edit')] })],
      });
      await after.dynamicTools.prepare([event]);

      expect(after.dynamicTools.get(event)?.[0].description).toBe('after the edit');
    });

    it('renders the tools a skill gained since it was loaded', async () => {
      const event = loadedEvent('skill-a');
      const before = setup({ skills: [createSkill('skill-a')] });
      await before.dynamicTools.prepare([event]);
      expect(before.dynamicTools.get(event)).toBeUndefined();

      const after = setup({
        skills: [createSkill('skill-a', { registry: ['registry.tool'] })],
        registryTools: [createExecutableTool('registry.tool')],
      });
      await after.dynamicTools.prepare([event]);

      expect(toolIds(after.dynamicTools.get(event))).toEqual(['registry.tool']);
    });
  });

  describe('sync', () => {
    const registeredIds = (toolManager: ReturnType<typeof createToolManager>) =>
      toolManager.syncDynamicTools.mock.calls
        .at(-1)?.[0]
        .tools.map((tool: { id: string }) => tool.id);

    it('syncs the tools of the loaded skills: inline tools as inline, registry tools as registry', async () => {
      const { dynamicTools, toolManager } = setup({
        skills: [
          createSkill('skill-a', {
            inline: [inlineTool('inline.tool')],
            registry: ['registry.tool'],
          }),
        ],
        registryTools: [createExecutableTool('registry.tool')],
      });
      await dynamicTools.prepare([loadedEvent('skill-a')]);

      await dynamicTools.sync(toolManager as any);

      expect(toolManager.syncDynamicTools).toHaveBeenCalledWith({
        source: 'skills',
        tools: [
          expect.objectContaining({ id: 'inline.tool', origin: ToolOrigin.inline }),
          expect.objectContaining({ id: 'registry.tool', origin: ToolOrigin.registry }),
        ],
      });
    });

    it('passes its logger, for the tool manager to warn about id clashes', async () => {
      const logger = { warn: jest.fn() };
      const { dynamicTools, toolManager } = setup({ logger });

      await dynamicTools.sync(toolManager as any);

      expect(toolManager.syncDynamicTools).toHaveBeenCalledWith(
        expect.objectContaining({ source: 'skills', logger })
      );
    });

    it('syncs no tools when no skill was loaded', async () => {
      const { dynamicTools, toolManager } = setup({
        skills: [createSkill('skill-a', { inline: [inlineTool('inline.tool')] })],
      });

      await dynamicTools.sync(toolManager as any);

      expect(registeredIds(toolManager)).toEqual([]);
    });

    it('syncs the tools of every skill prepared so far', async () => {
      const { dynamicTools, toolManager } = setup({
        skills: [
          createSkill('skill-a', { inline: [inlineTool('a.tool')] }),
          createSkill('skill-b', { inline: [inlineTool('b.tool')] }),
        ],
      });
      await dynamicTools.prepare([loadedEvent('skill-a')]);
      await dynamicTools.sync(toolManager as any);
      expect(registeredIds(toolManager)).toEqual(['a.tool']);

      // skill-b is loaded during the run
      await dynamicTools.prepare([loadedEvent('skill-b')]);
      await dynamicTools.sync(toolManager as any);

      expect(registeredIds(toolManager)).toEqual(['a.tool', 'b.tool']);
    });

    it('syncs a tool several loaded skills provide once', async () => {
      const { dynamicTools, toolManager } = setup({
        skills: [
          createSkill('skill-a', { registry: ['shared.tool'] }),
          createSkill('skill-b', { registry: ['shared.tool'] }),
        ],
        registryTools: [createExecutableTool('shared.tool')],
      });
      await dynamicTools.prepare([loadedEvent('skill-a'), loadedEvent('skill-b')]);

      await dynamicTools.sync(toolManager as any);

      expect(registeredIds(toolManager)).toEqual(['shared.tool']);
    });

    it('syncs the tools of a skill loaded twice once', async () => {
      const { dynamicTools, toolManager } = setup({
        skills: [createSkill('skill-a', { inline: [inlineTool('inline.tool')] })],
      });
      await dynamicTools.prepare([loadedEvent('skill-a'), loadedEvent('skill-a')]);

      await dynamicTools.sync(toolManager as any);

      expect(registeredIds(toolManager)).toEqual(['inline.tool']);
    });

    it('syncs no tools for a deleted skill', async () => {
      const { dynamicTools, toolManager } = setup({ skills: [] });
      await dynamicTools.prepare([loadedEvent('skill-a')]);

      await dynamicTools.sync(toolManager as any);

      expect(registeredIds(toolManager)).toEqual([]);
    });

    it('syncs no tools for a skill the agent no longer selects', async () => {
      const { dynamicTools, toolManager } = setup({
        skills: [createSkill('skill-a', { inline: [inlineTool('inline.tool')] })],
        selected: [],
      });
      await dynamicTools.prepare([loadedEvent('skill-a')]);

      await dynamicTools.sync(toolManager as any);

      expect(registeredIds(toolManager)).toEqual([]);
    });

    it('syncs no tools for a loaded skill without tools', async () => {
      const { dynamicTools, toolManager } = setup({ skills: [createSkill('skill-a')] });
      await dynamicTools.prepare([loadedEvent('skill-a')]);

      await dynamicTools.sync(toolManager as any);

      expect(registeredIds(toolManager)).toEqual([]);
    });

    it('still syncs a tool whose definition cannot be rendered', async () => {
      const { dynamicTools, toolManager, skillsService } = setup({
        skills: [createSkill('skill-a', { inline: [inlineTool('broken.tool')] })],
      });
      skillsService.convertSkillTool.mockImplementation(
        (tool: { id: string }) =>
          ({
            ...createExecutableTool(tool.id),
            getSchema: () => {
              throw new Error('no schema');
            },
          }) as ExecutableTool
      );
      await dynamicTools.prepare([loadedEvent('skill-a')]);

      await dynamicTools.sync(toolManager as any);

      expect(registeredIds(toolManager)).toEqual(['broken.tool']);
    });

    it('reuses the tools resolved for the definitions, resolving each skill once', async () => {
      const skill = createSkill('skill-a', { inline: [inlineTool('inline.tool')] });
      const getInlineTools = jest.spyOn(skill, 'getInlineTools');
      const { dynamicTools, toolManager } = setup({ skills: [skill] });

      await dynamicTools.prepare([loadedEvent('skill-a')]);
      await dynamicTools.sync(toolManager as any);
      await dynamicTools.sync(toolManager as any);

      expect(getInlineTools).toHaveBeenCalledTimes(1);
      expect(registeredIds(toolManager)).toEqual(['inline.tool']);
    });
  });
});

describe('SkillDynamicTools after a compaction', () => {
  const setup = (skills: InternalSkillDefinition[], selected?: string[]) => {
    const byId = new Map(skills.map((skill) => [skill.id, skill]));
    const selectedIds = new Set(selected ?? byId.keys());
    const dynamicTools = new SkillDynamicTools({
      skillsService: {
        get: jest.fn(async (id: string) => byId.get(id)),
        convertSkillTool: jest.fn((tool: { id: string; description: string }) =>
          createExecutableTool(tool.id, tool.description)
        ),
      } as any,
      skillsStore: { has: (id: string) => selectedIds.has(id) } as any,
      toolProvider: createToolProviderMock(),
      isNativeTool: () => false,
      request,
    });
    return { dynamicTools, toolManager: createToolManager() };
  };

  const registeredIds = (toolManager: ReturnType<typeof createToolManager>) =>
    toolManager.syncDynamicTools.mock.calls
      .at(-1)?.[0]
      .tools.map((tool: { id: string }) => tool.id);

  const skillA = () => createSkill('skill-a', { inline: [inlineTool('a.tool')] });
  const skillB = () => createSkill('skill-b', { inline: [inlineTool('b.tool')] });

  describe('restore', () => {
    it('syncs the tools of the skills a summary lists, whose events it hides', async () => {
      const { dynamicTools, toolManager } = setup([skillA(), skillB()]);

      await dynamicTools.restore(['skill-a']);
      await dynamicTools.sync(toolManager as any);

      expect(registeredIds(toolManager)).toEqual(['a.tool']);
    });

    it('syncs the restored skills with the ones a visible event loads', async () => {
      const { dynamicTools, toolManager } = setup([skillA(), skillB()]);

      await dynamicTools.restore(['skill-a']);
      await dynamicTools.prepare([loadedEvent('skill-b')]);
      await dynamicTools.sync(toolManager as any);

      expect(registeredIds(toolManager)).toEqual(['a.tool', 'b.tool']);
    });

    it('syncs no tools for a restored skill that was deleted or is no longer selected', async () => {
      const { dynamicTools, toolManager } = setup([skillB()], []);

      await dynamicTools.restore(['skill-a', 'skill-b']);
      await dynamicTools.sync(toolManager as any);

      expect(registeredIds(toolManager)).toEqual([]);
    });

    it('describes nothing by itself: the summary carries the definitions', async () => {
      const { dynamicTools } = setup([skillA()]);

      await dynamicTools.restore(['skill-a']);

      expect(dynamicTools.get(loadedEvent('skill-a'))).toBeUndefined();
    });

    it('lets a later load of a restored skill describe its tools', async () => {
      const { dynamicTools } = setup([skillA()]);
      const reloaded = loadedEvent('skill-a');

      await dynamicTools.restore(['skill-a']);
      await dynamicTools.prepare([reloaded]);

      expect(dynamicTools.get(reloaded)?.map((definition) => definition.tool_id)).toEqual([
        'a.tool',
      ]);
    });
  });

  describe('loadedSkillIds', () => {
    it('lists no skill before any is loaded', () => {
      const { dynamicTools } = setup([skillA()]);

      expect(dynamicTools.loadedSkillIds()).toEqual([]);
    });

    it('lists the restored skills, then the ones the prepared events load, each once', async () => {
      const { dynamicTools } = setup([skillA(), skillB()]);

      await dynamicTools.restore(['skill-a']);
      await dynamicTools.prepare([
        loadedEvent('skill-b'),
        loadedEvent('skill-a'),
        loadedEvent('skill-b'),
      ]);

      expect(dynamicTools.loadedSkillIds()).toEqual(['skill-a', 'skill-b']);
    });

    it('lists a loaded skill that provides no tools: it may gain some later', async () => {
      const { dynamicTools } = setup([createSkill('skill-a')]);

      await dynamicTools.prepare([loadedEvent('skill-a')]);

      expect(dynamicTools.loadedSkillIds()).toEqual(['skill-a']);
    });
  });
});

describe('SkillDynamicTools with tools the agent has in its native tool list', () => {
  /**
   * `skill-a` provides an inline tool and a registry tool the agent has natively, and one of each
   * it does not. `nativeToolIds` are the ones the agent has in its native tool list.
   */
  const setup = (nativeToolIds: string[]) => {
    const skill = createSkill('skill-a', {
      inline: [inlineTool('native.inline'), inlineTool('skill.inline')],
      registry: ['native.registry', 'skill.registry'],
    });
    const toolProvider = createToolProviderMock();
    toolProvider.list.mockResolvedValue([
      createExecutableTool('native.registry'),
      createExecutableTool('skill.registry'),
    ] as any);
    const dynamicTools = new SkillDynamicTools({
      skillsService: {
        get: jest.fn(async () => skill),
        convertSkillTool: jest.fn((tool: { id: string; description: string }) =>
          createExecutableTool(tool.id, tool.description)
        ),
      } as any,
      skillsStore: { has: () => true } as any,
      toolProvider,
      isNativeTool: (toolId) => nativeToolIds.includes(toolId),
      request,
    });
    return { dynamicTools };
  };

  const toolIds = (definitions: Array<{ tool_id: string }> | undefined) =>
    definitions?.map((definition) => definition.tool_id);

  it('leaves a native tool out of the definitions of the event', async () => {
    const { dynamicTools } = setup(['native.inline', 'native.registry']);
    const event = loadedEvent('skill-a');

    await dynamicTools.prepare([event]);

    expect(toolIds(dynamicTools.get(event))).toEqual(['skill.inline', 'skill.registry']);
  });

  it('carries no definitions when every tool of the skill is native', async () => {
    const { dynamicTools } = setup([
      'native.inline',
      'skill.inline',
      'native.registry',
      'skill.registry',
    ]);
    const event = loadedEvent('skill-a');

    await dynamicTools.prepare([event]);

    expect(dynamicTools.get(event)).toBeUndefined();
  });

  it('tells native tools apart when the definitions are read, not when they are prepared', async () => {
    // the events are prepared before the run adds its native tools
    const nativeToolIds: string[] = [];
    const { dynamicTools } = setup(nativeToolIds);
    const event = loadedEvent('skill-a');
    await dynamicTools.prepare([event]);

    nativeToolIds.push('native.inline', 'native.registry');

    expect(toolIds(dynamicTools.get(event))).toEqual(['skill.inline', 'skill.registry']);
  });
});
