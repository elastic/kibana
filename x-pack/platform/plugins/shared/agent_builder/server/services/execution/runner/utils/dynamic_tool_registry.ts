/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DynamicTool } from '@kbn/agent-builder-server/runner/tool_manager';

/**
 * Tools the model reaches through the `execute_dynamic_tool` meta-tool rather than through the
 * native tool list. Their definitions live in the transcript as text, so adding or removing one
 * leaves the bound tool list, and with it the prompt cache prefix, untouched.
 *
 * An id may be provided by several sources (`tool.source`): its tool is the one registered last,
 * and the tool of another source takes its place once that one is removed.
 */
export class DynamicToolRegistry {
  /** Every tool, in registration order: an id appears once per source providing it. */
  private entries: DynamicTool[] = [];
  /** The tool of each id, the last registered one. Rebuilt on every write, so reads are lookups. */
  private readonly resolved = new Map<string, DynamicTool>();

  /** Registers tools by id; registering an id again replaces the entry of the tool's source. */
  public register(tools: DynamicTool[]): void {
    const isRegisteredAgain = (entry: DynamicTool) =>
      tools.some((tool) => tool.id === entry.id && tool.source === entry.source);
    const keptEntries = this.entries.filter((entry) => !isRegisteredAgain(entry));

    this.setEntries([...keptEntries, ...tools]);
  }

  /** Makes the tools of a source the given ones, removing the ones it registered before. */
  public replace(source: DynamicTool['source'], tools: DynamicTool[]): void {
    const entriesOfOtherSources = this.entries.filter((entry) => entry.source !== source);

    this.setEntries([...entriesOfOtherSources, ...tools]);
  }

  /**
   * Removes the tools a source provides under the ids; an unknown id is ignored. An id another
   * source provides too stays registered, with that source's tool.
   */
  public unregister(source: DynamicTool['source'], toolIds: string[]): void {
    const isRemoved = (entry: DynamicTool) => entry.source === source && toolIds.includes(entry.id);
    const keptEntries = this.entries.filter((entry) => !isRemoved(entry));

    this.setEntries(keptEntries);
  }

  public get(toolId: string): DynamicTool | undefined {
    return this.resolved.get(toolId);
  }

  public has(toolId: string): boolean {
    return this.resolved.has(toolId);
  }

  /** One tool per id. */
  public list(): DynamicTool[] {
    return this.resolved.values().toArray();
  }

  public ids(): string[] {
    return this.resolved.keys().toArray();
  }

  /** Every tool of every source, so an id several sources provide is there once per source. */
  public listEntries(): readonly DynamicTool[] {
    return this.entries;
  }

  private setEntries(entries: DynamicTool[]): void {
    this.entries = entries;
    this.resolved.clear();
    for (const tool of entries) {
      // a later entry replaces an earlier one of the same id
      this.resolved.set(tool.id, tool);
    }
  }
}
