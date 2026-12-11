/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  DynamicToolDefinition,
  NoticeTimelineEvent,
  SkillLoadedEvent,
} from '@kbn/agent-builder-common';
import { isAttachmentEvent, isSkillLoadedEvent } from '@kbn/agent-builder-common';
import type { ToolManager } from '@kbn/agent-builder-server/runner';
import {
  AttachmentDynamicTools,
  type AttachmentDynamicToolsOptions,
} from './attachment_dynamic_tools';
import type { DynamicToolSource } from './dynamic_tool_source';
import { SkillDynamicTools, type SkillDynamicToolsOptions } from './skill_dynamic_tools';

export type DynamicToolsOptions = AttachmentDynamicToolsOptions &
  SkillDynamicToolsOptions & {
    /**
     * The skills a compaction summary lists as loaded (`loaded_skill_ids`): it hides their
     * `skill_loaded` events, so they are restored before the first events are prepared.
     */
    restoredSkillIds?: readonly string[];
  };

/**
 * The dynamic tools of a run, whatever makes them available: the active attachments and the
 * loaded skills. Owns a source for each, gives each event to the source it belongs to, and keeps
 * the order the sources are synced in: the skills, then the attachments, so an attachment's tool
 * wins an id both provide.
 */
export class DynamicTools implements DynamicToolSource<NoticeTimelineEvent> {
  private readonly attachments: AttachmentDynamicTools;
  private readonly skills: SkillDynamicTools;
  private readonly restoredSkillIds: readonly string[];
  /** The restore of the summary's skills, started once. */
  private summarySkillsRestored?: Promise<void>;

  constructor({
    attachmentStateManager,
    attachmentsService,
    formatContext,
    toolProvider,
    isNativeTool,
    skillsService,
    skillsStore,
    request,
    logger,
    restoredSkillIds = [],
  }: DynamicToolsOptions) {
    this.attachments = new AttachmentDynamicTools({
      attachmentStateManager,
      attachmentsService,
      formatContext,
      toolProvider,
      isNativeTool,
      logger,
    });
    this.skills = new SkillDynamicTools({
      skillsService,
      skillsStore,
      toolProvider,
      request,
      logger,
    });
    this.restoredSkillIds = restoredSkillIds;
  }

  /** Resolves the definitions of the events that carry them; call before rendering the events. */
  async prepare(events: readonly NoticeTimelineEvent[]): Promise<void> {
    await Promise.all([
      this.attachments.prepare(events.filter(isAttachmentEvent)),
      this.prepareSkills(events.filter(isSkillLoadedEvent)),
    ]);
  }

  /** The definitions the event carries; undefined when it carries none or was not prepared. */
  get(event: NoticeTimelineEvent): DynamicToolDefinition[] | undefined {
    return isSkillLoadedEvent(event) ? this.skills.get(event) : this.attachments.get(event);
  }

  /** Makes the registered dynamic tools the ones the sources provide now. */
  async sync(toolManager: ToolManager): Promise<void> {
    await this.skills.sync(toolManager);
    await this.attachments.sync(toolManager);
  }

  /**
   * Makes what the events of a tool batch announce available from the next model call: resolves
   * their definitions, then syncs the tools. Only the definitions of the sources the events belong
   * to are resolved. Syncing the skills registers their tools last, so the attachments are synced
   * after them also when no attachment changed: their tool keeps winning an id both provide.
   */
  async announce(events: readonly NoticeTimelineEvent[], toolManager: ToolManager): Promise<void> {
    const attachmentEvents = events.filter(isAttachmentEvent);
    const skillEvents = events.filter(isSkillLoadedEvent);
    await Promise.all([
      attachmentEvents.length > 0 ? this.attachments.prepare(attachmentEvents) : undefined,
      skillEvents.length > 0 ? this.prepareSkills(skillEvents) : undefined,
    ]);
    if (skillEvents.length > 0) {
      await this.skills.sync(toolManager);
    }
    if (skillEvents.length > 0 || attachmentEvents.length > 0) {
      await this.attachments.sync(toolManager);
    }
  }

  /**
   * The definitions of the tools the active attachments make available that no event describes;
   * see `AttachmentDynamicTools.unannouncedDefinitions`. Skills have none: a loaded skill always
   * has an event, or a summary that carries its definitions.
   */
  unannouncedDefinitions(events: readonly NoticeTimelineEvent[]): Promise<DynamicToolDefinition[]> {
    return this.attachments.unannouncedDefinitions(events.filter(isAttachmentEvent));
  }

  /** The ids of the skills loaded so far, for the next compaction summary to list. */
  loadedSkillIds(): string[] {
    return this.skills.loadedSkillIds();
  }

  private async prepareSkills(events: SkillLoadedEvent[]): Promise<void> {
    await this.restoreSkills();
    await this.skills.prepare(events);
  }

  private restoreSkills(): Promise<void> {
    if (!this.summarySkillsRestored) {
      this.summarySkillsRestored =
        this.restoredSkillIds.length > 0
          ? this.skills.restore(this.restoredSkillIds)
          : Promise.resolve();
    }
    return this.summarySkillsRestored;
  }
}
