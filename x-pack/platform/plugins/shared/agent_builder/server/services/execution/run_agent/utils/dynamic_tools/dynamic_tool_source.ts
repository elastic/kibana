/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DynamicToolDefinition } from '@kbn/agent-builder-common';
import type { ToolManager } from '@kbn/agent-builder-server/runner';

/**
 * Something that makes dynamic tools available to a run and announces them with timeline events:
 * the active attachments, the loaded skills.
 *
 * Rendering an event is synchronous but resolving its tools is not, so `prepare` resolves the
 * definitions beforehand and `get` reads what was resolved.
 */
export interface DynamicToolSource<TEvent> {
  /** Resolves the definitions of the events that carry them; call before rendering the events. */
  prepare(events: readonly TEvent[]): Promise<void>;
  /** The definitions the event carries; undefined when it carries none or was not prepared. */
  get(event: TEvent): DynamicToolDefinition[] | undefined;
  /**
   * Makes the source's dynamic tools the ones it provides now: the tool manager registers them
   * and removes the ones the source no longer provides.
   */
  sync(toolManager: ToolManager): Promise<void>;
}
