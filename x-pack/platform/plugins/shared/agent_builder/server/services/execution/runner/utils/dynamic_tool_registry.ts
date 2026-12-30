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
 * An id may be provided by several sources (`tool.source`): its tool is the one of the source
 * that replaced its tools last, and the tool of another source takes its place once that source
 * no longer provides it.
 */
export class DynamicToolRegistry {
  /** Every tool, in registration order: an id appears once per source providing it. */
  private entries: DynamicTool[] = [];
  /** The tool of each id, the last registered one. Rebuilt on every write, so reads are lookups. */
  private readonly resolved = new Map<string, DynamicTool>();

  /** Makes the tools of a source the given ones, removing the ones it registered before. */
  public replace(source: DynamicTool['source'], tools: DynamicTool[]): void {
    const entriesOfOtherSources = this.entries.filter((entry) => entry.source !== source);

    this.setEntries([...entriesOfOtherSources, ...tools]);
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

  private setEntries(entries: DynamicTool[]): void {
    this.entries = entries;
    this.resolved.clear();
    for (const tool of entries) {
      // a later entry replaces an earlier one of the same id
      this.resolved.set(tool.id, tool);
    }
  }
}
