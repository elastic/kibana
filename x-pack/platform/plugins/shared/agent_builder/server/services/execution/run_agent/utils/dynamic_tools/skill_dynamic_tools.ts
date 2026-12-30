/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { DynamicToolDefinition, SkillLoadedEvent } from '@kbn/agent-builder-common';
import { ToolOrigin } from '@kbn/agent-builder-common';
import { renderDynamicToolDefinition } from '@kbn/agent-builder-genai-utils/langchain';
import type { ExecutableTool, ToolProvider } from '@kbn/agent-builder-server';
import type { SkillsService, SkillsStore, ToolManager } from '@kbn/agent-builder-server/runner';
import type { ExecutableToolWithOrigin } from '@kbn/agent-builder-server/runner/tool_manager';
import type { DynamicToolSource } from './dynamic_tool_source';
import { pickTools } from '../select_tools';

export interface SkillDynamicToolsOptions {
  skillsService: SkillsService;
  /** The skills the agent is configured with: a skill it no longer selects provides no tools. */
  skillsStore: Pick<SkillsStore, 'has'>;
  toolProvider: ToolProvider;
  /**
   * Whether the agent has the tool in its native tool list. It calls such a tool directly, so a
   * skill's tool it has natively is not described. The tool manager skips it when the tools are
   * synced. Asked when the definitions are read, not in `prepare`, which runs before the run adds
   * its native tools.
   */
  isNativeTool: (toolId: string) => boolean;
  request: KibanaRequest;
  logger?: Logger;
}

/** What a loaded skill provides: its tools, and the definitions of those that render. */
interface SkillTools {
  tools: ExecutableToolWithOrigin[];
  definitions: DynamicToolDefinition[];
}

const NO_TOOLS: SkillTools = { tools: [], definitions: [] };

/** A load is one tool call loading one skill. */
const loadKey = (event: SkillLoadedEvent): string =>
  `${event.data.skill_id}@${event.data.tool_call_id}`;

/**
 * The tools the skills a conversation has loaded make available, as dynamic tools: a skill's inline
 * tools and the registry tools it declares. A `skill_loaded` event stores no definitions: they are
 * derived from the skill as it is now, so an edited skill is described as edited, and a skill that
 * was deleted or that the agent no longer selects provides nothing. Used two ways:
 *
 * - `prepare` and `get` give the definitions a `skill_loaded` event renders. A tool is described
 *   once, by the first prepared event whose skill provides it: events are prepared in timeline
 *   order, so the event renders the same on every prompt build.
 * - `sync` keeps the tools of the loaded skills registered as dynamic tools: it gives the tool
 *   manager the tools of every skill `prepare` saw or `restore` was given, and the tool manager
 *   removes the ones it was given before that are no longer provided.
 */
export class SkillDynamicTools implements DynamicToolSource<SkillLoadedEvent> {
  /** What each loaded skill provides, by skill id, resolved once, in the order first seen. */
  private readonly skills = new Map<string, Promise<SkillTools>>();
  /** The same, once resolved, for the synchronous `get`. */
  private readonly resolved = new Map<string, SkillTools>();
  /** The load (by key) whose event describes each tool, by tool id. */
  private readonly owners = new Map<string, string>();
  /** The tool provider's listing, taken once: the registry tools of every skill are picked from it. */
  private listing?: Promise<ExecutableTool[]>;

  constructor(private readonly options: SkillDynamicToolsOptions) {}

  async prepare(events: readonly SkillLoadedEvent[]): Promise<void> {
    await Promise.all(events.map((event) => this.resolve(event.data.skill_id)));
    // A tool not described yet is described by the first of these events whose skill provides it.
    events.forEach((event) => {
      const key = loadKey(event);
      this.resolved.get(event.data.skill_id)?.definitions.forEach((definition) => {
        if (!this.owners.has(definition.tool_id)) {
          this.owners.set(definition.tool_id, key);
        }
      });
    });
  }

  get(event: SkillLoadedEvent): DynamicToolDefinition[] | undefined {
    const key = loadKey(event);
    const owned = (this.resolved.get(event.data.skill_id)?.definitions ?? []).filter(
      (definition) =>
        this.owners.get(definition.tool_id) === key &&
        !this.options.isNativeTool(definition.tool_id)
    );
    return owned.length > 0 ? owned : undefined;
  }

  /**
   * Counts the skills as loaded without an event: the ones a compaction summary lists
   * (`loaded_skill_ids`), whose events it hides. Their tools are synced like the others, and no
   * event describes them: the summary carries the definitions it snapshotted.
   */
  async restore(skillIds: readonly string[]): Promise<void> {
    await Promise.all(skillIds.map((skillId) => this.resolve(skillId)));
  }

  /**
   * The ids of the skills loaded so far: the restored ones and the ones of the prepared events,
   * each once, in the order first seen. Also a skill that provides no tools now: it may later.
   */
  loadedSkillIds(): string[] {
    return this.skills.keys().toArray();
  }

  async sync(toolManager: ToolManager): Promise<void> {
    const skills = await Promise.all(this.skills.values());
    // A tool several loaded skills provide is one tool: registered once.
    const tools = new Map(skills.flatMap((skill) => skill.tools).map((tool) => [tool.id, tool]));
    toolManager.syncDynamicTools({
      source: 'skills',
      tools: tools.values().toArray(),
      logger: this.options.logger,
    });
  }

  private resolve(skillId: string): Promise<SkillTools> {
    let skill = this.skills.get(skillId);
    if (!skill) {
      skill = this.resolveSkill(skillId).then((tools) => {
        this.resolved.set(skillId, tools);
        return tools;
      });
      this.skills.set(skillId, skill);
    }
    return skill;
  }

  /**
   * A skill that cannot be resolved provides no tools rather than failing the run: the model loads
   * it again when it needs it, and that load reports the error.
   */
  private async resolveSkill(skillId: string): Promise<SkillTools> {
    const { skillsService, skillsStore, logger } = this.options;
    if (!skillsStore.has(skillId)) {
      return NO_TOOLS;
    }
    try {
      const skill = await skillsService.get(skillId);
      if (!skill) {
        return NO_TOOLS;
      }
      const [inlineTools, registryToolIds] = await Promise.all([
        skill.getInlineTools?.() ?? [],
        skill.getRegistryTools(),
      ]);
      const tools: ExecutableToolWithOrigin[] = [
        ...inlineTools.map((tool) => ({
          ...skillsService.convertSkillTool(tool),
          origin: ToolOrigin.inline,
        })),
        ...(await this.pickRegistryTools(registryToolIds)).map((tool) => ({
          ...tool,
          origin: ToolOrigin.registry,
        })),
      ];
      const definitions = await Promise.all(tools.map((tool) => this.renderDefinition(tool)));
      return {
        tools,
        definitions: definitions.filter((def): def is DynamicToolDefinition => def !== undefined),
      };
    } catch (error) {
      logger?.warn(
        `Failed to resolve the tools of loaded skill ${skillId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return NO_TOOLS;
    }
  }

  /** The registry tools under the ids; an id the registry does not have yields none. */
  private async pickRegistryTools(toolIds: string[]): Promise<ExecutableTool[]> {
    if (toolIds.length === 0) {
      return [];
    }
    const { toolProvider, request } = this.options;
    return pickTools({
      toolProvider: {
        has: (options) => toolProvider.has(options),
        get: (options) => toolProvider.get(options),
        list: (options) => (this.listing ??= toolProvider.list(options)),
      },
      selection: [{ tool_ids: toolIds }],
      request,
    });
  }

  /**
   * A tool whose description or schema cannot be rendered is left undescribed rather than failing
   * the run.
   */
  private async renderDefinition(tool: ExecutableTool): Promise<DynamicToolDefinition | undefined> {
    try {
      return await renderDynamicToolDefinition(tool);
    } catch (error) {
      this.options.logger?.warn(
        `Failed to render the definition of skill tool ${tool.id}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return undefined;
    }
  }
}
