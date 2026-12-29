/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OpenConversationSidebarOptions } from '@kbn/agent-builder-browser';

export type { OpenConversationSidebarOptions };

export interface OpenSidebarInternalOptions extends OpenConversationSidebarOptions {
  /** Identifies the session and agent for which this conversation is saved as the last chat. */
  conversationStorageScope?: Pick<OpenConversationSidebarOptions, 'sessionTag' | 'agentId'>;
}
