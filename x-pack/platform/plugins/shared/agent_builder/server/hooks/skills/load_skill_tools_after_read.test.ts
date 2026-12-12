/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import type { AfterToolCallHookContext } from '@kbn/agent-builder-server';
import { internalTools } from '@kbn/agent-builder-common/tools';
import { FileEntryType } from '@kbn/agent-builder-server/runner/filestore';
import type { FileEntry } from '@kbn/agent-builder-server/runner/filestore';
import type {
  SkillFileEntry,
  SkillReferencedContentFileEntry,
} from '../../services/execution/runner/store/volumes/skills/types';
import type { InternalSkillDefinition } from '@kbn/agent-builder-server/skills';
import type { SkillBoundedTool } from '@kbn/agent-builder-server/skills';
import { ToolType } from '@kbn/agent-builder-common';
import type { AnalyticsService, TrackingService } from '../../telemetry';
import { createToolHandlerContextMock, type ToolHandlerContextMock } from '../../test_utils/runner';
import { createMockedExecutableTool } from '../../test_utils/tools';
import { createLoadSkillToolsAfterRead } from './load_skill_tools_after_read';

const createAnalyticsServiceMock = (): jest.Mocked<
  Pick<AnalyticsService, 'reportSkillInvoked'>
> => ({
  reportSkillInvoked: jest.fn(),
});

const createTrackingServiceMock = (): jest.Mocked<
  Pick<TrackingService, 'trackSkillInvocation'>
> => ({
  trackSkillInvocation: jest.fn(),
});

const createSkillFileEntry = (
  overrides: Partial<{ path: string; skillId: string }> = {}
): SkillFileEntry => ({
  path: overrides.path ?? '/platform/my-skill/SKILL.md',
  type: 'file',
  metadata: {
    type: FileEntryType.skill,
    id: overrides.skillId ?? 'test-skill',
    token_count: 100,
    readonly: true,
    skill_name: 'my-skill',
    skill_description: 'A test skill',
    skill_id: overrides.skillId ?? 'test-skill',
  },
  content: {
    raw: { body: 'skill content' },
    plain_text: 'skill content',
  },
});

const createNonSkillFileEntry = (): FileEntry => ({
  path: 'results/some-tool/output.json',
  type: 'file',
  metadata: {
    type: FileEntryType.toolResult,
    id: 'result-1',
    token_count: 50,
    readonly: true,
  },
  content: {
    raw: { data: 'some result' },
    plain_text: 'some result',
  },
});

const createMockSkill = (
  overrides: Partial<InternalSkillDefinition> = {}
): InternalSkillDefinition => ({
  id: 'test-skill',
  name: 'my-skill',
  description: 'A test skill',
  content: 'skill content',
  readonly: true,
  basePath: 'skills/platform',
  getRegistryTools: jest.fn().mockReturnValue([]),
  getInlineTools: jest.fn().mockReturnValue([]),
  referencedContentCount: 0,
  experimental: false,
  ...overrides,
});

const createHookContext = ({
  toolId = internalTools.readFile,
  toolParams = { path: '/skills/platform/my-skill/SKILL.md' },
  toolHandlerContext,
}: {
  toolId?: string;
  toolParams?: Record<string, unknown>;
  toolHandlerContext: ToolHandlerContextMock;
}): AfterToolCallHookContext => ({
  toolId,
  toolCallId: 'call-1',
  toolParams,
  source: 'agent',
  request: toolHandlerContext.request,
  toolReturn: { results: [] },
  toolHandlerContext,
});

describe('createLoadSkillToolsAfterRead', () => {
  let toolHandlerContext: ToolHandlerContextMock;
  const loadSkillToolsAfterRead = createLoadSkillToolsAfterRead();

  beforeEach(() => {
    toolHandlerContext = createToolHandlerContextMock();
  });

  describe('early exits', () => {
    it('does nothing when toolId is not the read tool', async () => {
      const context = createHookContext({
        toolId: 'some-other-tool',
        toolHandlerContext,
      });

      await loadSkillToolsAfterRead(context);

      expect(toolHandlerContext.skillsStore.getEntry).not.toHaveBeenCalled();
      expect(toolHandlerContext.skillLoads.record).not.toHaveBeenCalled();
    });

    it('does nothing when path param is missing', async () => {
      const context = createHookContext({
        toolParams: {},
        toolHandlerContext,
      });

      await loadSkillToolsAfterRead(context);

      expect(toolHandlerContext.skillsStore.getEntry).not.toHaveBeenCalled();
      expect(toolHandlerContext.skillLoads.record).not.toHaveBeenCalled();
    });

    it('does nothing when filestore returns no entry for the path', async () => {
      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(undefined);

      const context = createHookContext({ toolHandlerContext });

      await loadSkillToolsAfterRead(context);

      expect(toolHandlerContext.skillsStore.getEntry).toHaveBeenCalledWith(
        '/platform/my-skill/SKILL.md'
      );
      expect(toolHandlerContext.skillLoads.record).not.toHaveBeenCalled();
    });

    it('does nothing when the file entry is not a skill file', async () => {
      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(createNonSkillFileEntry());

      const context = createHookContext({ toolHandlerContext });

      await loadSkillToolsAfterRead(context);

      expect(toolHandlerContext.skillLoads.record).not.toHaveBeenCalled();
    });

    it('logs a warning and does not add tools when skill is not found in registry', async () => {
      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(createSkillFileEntry());
      toolHandlerContext.skills.get.mockResolvedValue(undefined);

      const context = createHookContext({ toolHandlerContext });

      await loadSkillToolsAfterRead(context);

      expect(toolHandlerContext.skills.get).toHaveBeenCalledWith('test-skill');
      expect(toolHandlerContext.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining("Skill 'test-skill' not found in registry")
      );
      expect(toolHandlerContext.skillLoads.record).not.toHaveBeenCalled();
    });
  });

  describe('skill tool loading', () => {
    /** A converted tool, with what its definition is rendered from. */
    const executableTool = (id: string) =>
      ({ id, description: `${id} tool`, getSchema: () => z.object({}) }) as any;

    const recordedLoad = { skill_id: 'test-skill', tool_call_id: 'call-1' };

    it('records the load of a skill with inline tools, checking they convert', async () => {
      const inlineTool = { id: 'inline-1', type: ToolType.builtin } as SkillBoundedTool;
      const convertedTool = executableTool('inline-1-converted');

      const skill = createMockSkill({
        getInlineTools: jest.fn().mockReturnValue([inlineTool]),
        getRegistryTools: jest.fn().mockReturnValue([]),
      });

      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(createSkillFileEntry());
      toolHandlerContext.skills.get.mockResolvedValue(skill);
      toolHandlerContext.skills.convertSkillTool.mockReturnValue(convertedTool);

      const context = createHookContext({ toolHandlerContext });

      await loadSkillToolsAfterRead(context);

      expect(skill.getInlineTools).toHaveBeenCalled();
      expect(toolHandlerContext.skills.convertSkillTool).toHaveBeenCalledWith(inlineTool);
      expect(toolHandlerContext.skillLoads.record).toHaveBeenCalledWith(recordedLoad);
    });

    it('records the load of a skill with registry tools', async () => {
      const registryTool = executableTool('registry-tool-1');
      const skill = createMockSkill({
        getInlineTools: jest.fn().mockReturnValue([]),
        getRegistryTools: jest.fn().mockReturnValue(['registry-tool-1']),
      });

      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(createSkillFileEntry());
      toolHandlerContext.skills.get.mockResolvedValue(skill);
      toolHandlerContext.toolProvider.list.mockResolvedValue([registryTool]);

      const context = createHookContext({ toolHandlerContext });

      await loadSkillToolsAfterRead(context);

      expect(skill.getRegistryTools).toHaveBeenCalled();
      expect(toolHandlerContext.skillLoads.record).toHaveBeenCalledWith(recordedLoad);
    });

    it('records the load once for a skill with both inline and registry tools', async () => {
      const inlineTool = { id: 'inline-1', type: ToolType.builtin } as SkillBoundedTool;
      const convertedInline = executableTool('inline-1-converted');
      const registryTool = executableTool('registry-1');

      const skill = createMockSkill({
        getInlineTools: jest.fn().mockReturnValue([inlineTool]),
        getRegistryTools: jest.fn().mockReturnValue(['registry-1']),
      });

      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(createSkillFileEntry());
      toolHandlerContext.skills.get.mockResolvedValue(skill);
      toolHandlerContext.skills.convertSkillTool.mockReturnValue(convertedInline);
      toolHandlerContext.toolProvider.list.mockResolvedValue([registryTool]);

      const context = createHookContext({ toolHandlerContext });

      await loadSkillToolsAfterRead(context);

      expect(toolHandlerContext.skillLoads.record).toHaveBeenCalledTimes(1);
      expect(toolHandlerContext.skillLoads.record).toHaveBeenCalledWith(recordedLoad);
    });

    it('records the load of a skill with no getInlineTools method and no tools', async () => {
      const skill = createMockSkill({
        getInlineTools: undefined,
        getRegistryTools: jest.fn().mockReturnValue([]),
      });

      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(createSkillFileEntry());
      toolHandlerContext.skills.get.mockResolvedValue(skill);

      const context = createHookContext({ toolHandlerContext });

      await loadSkillToolsAfterRead(context);

      expect(toolHandlerContext.skillLoads.record).toHaveBeenCalledWith(recordedLoad);
    });

    it('uses the skill_id from file entry metadata to look up the skill', async () => {
      const skill = createMockSkill({ id: 'custom-skill-id' });

      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(
        createSkillFileEntry({ skillId: 'custom-skill-id' })
      );
      toolHandlerContext.skills.get.mockResolvedValue(skill);

      const context = createHookContext({ toolHandlerContext });

      await loadSkillToolsAfterRead(context);

      expect(toolHandlerContext.skills.get).toHaveBeenCalledWith('custom-skill-id');
    });
  });

  describe('registry tools limit', () => {
    it('throws when a skill returns more than 25 registry tools', async () => {
      const tooManyToolIds = Array.from({ length: 26 }, (_, i) => `tool-${i}`);
      const skill = createMockSkill({
        getRegistryTools: jest.fn().mockReturnValue(tooManyToolIds),
      });

      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(createSkillFileEntry());
      toolHandlerContext.skills.get.mockResolvedValue(skill);

      const context = createHookContext({ toolHandlerContext });

      await expect(loadSkillToolsAfterRead(context)).rejects.toThrow(
        /returned 26 registry tools, exceeding the 25-tool limit/
      );
      expect(toolHandlerContext.skillLoads.record).not.toHaveBeenCalled();
    });

    it('does not throw when a skill returns exactly 25 registry tools', async () => {
      const toolIds = Array.from({ length: 25 }, (_, i) => `tool-${i}`);
      const skill = createMockSkill({
        getRegistryTools: jest.fn().mockReturnValue(toolIds),
      });

      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(createSkillFileEntry());
      toolHandlerContext.skills.get.mockResolvedValue(skill);
      toolHandlerContext.toolProvider.list.mockResolvedValue(
        toolIds.map((id) => createMockedExecutableTool({ id }))
      );

      const context = createHookContext({ toolHandlerContext });

      await expect(loadSkillToolsAfterRead(context)).resolves.not.toThrow();
      expect(toolHandlerContext.skillLoads.record).toHaveBeenCalled();
    });
  });

  describe('telemetry', () => {
    let analyticsService: jest.Mocked<Pick<AnalyticsService, 'reportSkillInvoked'>>;
    let trackingService: jest.Mocked<Pick<TrackingService, 'trackSkillInvocation'>>;
    let loadSkillToolsAfterReadWithTelemetry: ReturnType<typeof createLoadSkillToolsAfterRead>;

    beforeEach(() => {
      analyticsService = createAnalyticsServiceMock();
      trackingService = createTrackingServiceMock();
      loadSkillToolsAfterReadWithTelemetry = createLoadSkillToolsAfterRead({
        analyticsService: analyticsService as unknown as AnalyticsService,
        trackingService: trackingService as unknown as TrackingService,
      });
    });

    it('reports SkillInvoked with classification and the agent context from the run stack', async () => {
      const skill = createMockSkill({
        id: 'security-skill',
        readonly: true,
        basePath: 'skills/security/foo',
        getInlineTools: jest.fn().mockReturnValue([]),
        getRegistryTools: jest.fn().mockReturnValue([]),
      });

      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(
        createSkillFileEntry({ skillId: 'security-skill' })
      );
      toolHandlerContext.skills.get.mockResolvedValue(skill);
      toolHandlerContext.runContext = {
        runId: 'run-1',
        stack: [
          { type: 'agent', agentId: 'my_agent', conversationId: 'conv-1', executionId: 'exec-1' },
          { type: 'tool', toolId: 'some-tool' },
        ],
      };

      const context = createHookContext({ toolHandlerContext });

      await loadSkillToolsAfterReadWithTelemetry(context);

      expect(analyticsService.reportSkillInvoked).toHaveBeenCalledWith({
        skillId: 'security-skill',
        origin: 'builtin',
        solutionArea: 'security',
        pluginId: undefined,
        agentId: 'my_agent',
        conversationId: 'conv-1',
        executionId: 'exec-1',
        toolCount: 0,
      });
    });

    it('passes the actual tool count (inline + registry) to reportSkillInvoked', async () => {
      const inlineTool = { id: 'inline-1', type: ToolType.builtin } as SkillBoundedTool;
      const convertedInline = {
        id: 'inline-1-converted',
        description: 'inline',
        getSchema: () => z.object({}),
      } as any;
      const registryTool = {
        id: 'registry-1',
        description: 'registry',
        getSchema: () => z.object({}),
      } as any;

      const skill = createMockSkill({
        getInlineTools: jest.fn().mockReturnValue([inlineTool]),
        getRegistryTools: jest.fn().mockReturnValue(['registry-1']),
      });

      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(createSkillFileEntry());
      toolHandlerContext.skills.get.mockResolvedValue(skill);
      toolHandlerContext.skills.convertSkillTool.mockReturnValue(convertedInline);
      toolHandlerContext.toolProvider.list.mockResolvedValue([registryTool]);

      const context = createHookContext({ toolHandlerContext });

      await loadSkillToolsAfterReadWithTelemetry(context);

      expect(analyticsService.reportSkillInvoked).toHaveBeenCalledWith(
        expect.objectContaining({ toolCount: 2 })
      );
    });

    it('passes pluginId for plugin-backed skills', async () => {
      const skill = createMockSkill({
        id: 'my-plugin-skill',
        readonly: false,
        plugin_id: 'plugin-uuid-1',
        basePath: '/skills/my-plugin',
      });

      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(
        createSkillFileEntry({ skillId: 'my-plugin-skill' })
      );
      toolHandlerContext.skills.get.mockResolvedValue(skill);

      const context = createHookContext({ toolHandlerContext });

      await loadSkillToolsAfterReadWithTelemetry(context);

      expect(analyticsService.reportSkillInvoked).toHaveBeenCalledWith(
        expect.objectContaining({
          skillId: 'my-plugin-skill',
          origin: 'plugin',
          solutionArea: 'plugin',
          pluginId: 'plugin-uuid-1',
        })
      );
      expect(trackingService.trackSkillInvocation).toHaveBeenCalledWith('plugin');
    });

    it('calls trackSkillInvocation with the correct origin when a skill is invoked', async () => {
      const skill = createMockSkill({
        id: 'security-skill',
        readonly: true,
        basePath: 'skills/security/foo',
        getInlineTools: jest.fn().mockReturnValue([]),
        getRegistryTools: jest.fn().mockReturnValue([]),
      });

      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(
        createSkillFileEntry({ skillId: 'security-skill' })
      );
      toolHandlerContext.skills.get.mockResolvedValue(skill);
      toolHandlerContext.runContext = {
        runId: 'run-1',
        stack: [
          { type: 'agent', agentId: 'my_agent', conversationId: 'conv-1', executionId: 'exec-1' },
        ],
      };

      const context = createHookContext({ toolHandlerContext });

      await loadSkillToolsAfterReadWithTelemetry(context);

      expect(trackingService.trackSkillInvocation).toHaveBeenCalledTimes(1);
      expect(trackingService.trackSkillInvocation).toHaveBeenCalledWith('builtin');
    });

    it('does not call trackSkillInvocation when no tracking service is provided', async () => {
      const loadSkillToolsAfterReadAnalyticsOnly = createLoadSkillToolsAfterRead({
        analyticsService: analyticsService as unknown as AnalyticsService,
      });

      const skill = createMockSkill();

      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(createSkillFileEntry());
      toolHandlerContext.skills.get.mockResolvedValue(skill);

      const context = createHookContext({ toolHandlerContext });

      await loadSkillToolsAfterReadAnalyticsOnly(context);

      expect(trackingService.trackSkillInvocation).not.toHaveBeenCalled();
    });

    it('does not report telemetry when no analytics service is provided', async () => {
      const skill = createMockSkill();

      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(createSkillFileEntry());
      toolHandlerContext.skills.get.mockResolvedValue(skill);

      const context = createHookContext({ toolHandlerContext });

      await loadSkillToolsAfterRead(context);

      expect(analyticsService.reportSkillInvoked).not.toHaveBeenCalled();
    });

    it('does not throw and warns when reportSkillInvoked throws', async () => {
      const skill = createMockSkill();

      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(createSkillFileEntry());
      toolHandlerContext.skills.get.mockResolvedValue(skill);
      analyticsService.reportSkillInvoked.mockImplementation(() => {
        throw new Error('boom');
      });

      const context = createHookContext({ toolHandlerContext });

      await expect(loadSkillToolsAfterReadWithTelemetry(context)).resolves.not.toThrow();
      expect(toolHandlerContext.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to report SkillInvoked telemetry')
      );
      // The load was still recorded even though telemetry failed.
      expect(toolHandlerContext.skillLoads.record).toHaveBeenCalled();
      expect(trackingService.trackSkillInvocation).not.toHaveBeenCalled();
    });
  });

  describe('skill_reference_content entries', () => {
    it('does not trigger tool loading for skill reference content entries', async () => {
      const refContentEntry: SkillReferencedContentFileEntry = {
        path: 'skills/platform/my-skill/ref/content.md',
        type: 'file',
        metadata: {
          type: FileEntryType.skillReferenceContent,
          id: 'test-skill',
          token_count: 50,
          readonly: true,
          skill_id: 'test-skill',
        },
        content: {
          raw: { body: 'reference content' },
          plain_text: 'reference content',
        },
      };

      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(refContentEntry);

      const context = createHookContext({ toolHandlerContext });

      await loadSkillToolsAfterRead(context);

      expect(toolHandlerContext.skills.get).not.toHaveBeenCalled();
      expect(toolHandlerContext.skillLoads.record).not.toHaveBeenCalled();
    });
  });

  describe('the result of the read', () => {
    const inlineTool = { id: 'inline-1', type: ToolType.builtin } as SkillBoundedTool;
    const convertedInline = {
      id: 'inline-1',
      description: 'Inline tool',
      getSchema: () => z.object({ query: z.string() }),
    } as any;
    const fileResult = { tool_result_id: 'r-1', type: 'other' as const, data: { body: 'skill' } };

    beforeEach(() => {
      toolHandlerContext.skillsStore.getEntry.mockResolvedValue(createSkillFileEntry());
      toolHandlerContext.skills.get.mockResolvedValue(
        createMockSkill({ getInlineTools: jest.fn().mockReturnValue([inlineTool]) })
      );
      toolHandlerContext.skills.convertSkillTool.mockReturnValue(convertedInline);
    });

    it('leaves the result alone for a skill with tools: its skill_loaded event announces them', async () => {
      const context = createHookContext({ toolHandlerContext });
      context.toolReturn = { results: [fileResult] };

      await expect(loadSkillToolsAfterRead(context)).resolves.toBeUndefined();

      expect(context.toolReturn).toEqual({ results: [fileResult] });
      expect(toolHandlerContext.skillLoads.record).toHaveBeenCalledWith({
        skill_id: 'test-skill',
        tool_call_id: 'call-1',
      });
      expect(toolHandlerContext.toolManager.addTools).not.toHaveBeenCalled();
    });

    it('leaves the result alone when the skill has no tools', async () => {
      toolHandlerContext.skills.get.mockResolvedValue(createMockSkill());
      const context = createHookContext({ toolHandlerContext });
      context.toolReturn = { results: [fileResult] };

      await expect(loadSkillToolsAfterRead(context)).resolves.toBeUndefined();
    });

    it('leaves a prompt return alone', async () => {
      const context = createHookContext({ toolHandlerContext });
      context.toolReturn = { prompt: {} as any };

      await expect(loadSkillToolsAfterRead(context)).resolves.toBeUndefined();
    });
  });
});
