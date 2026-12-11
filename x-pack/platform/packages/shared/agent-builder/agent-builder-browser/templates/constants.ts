/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const ATTACHMENTS_TAB_ID = 'attachments';

export const TIMELINE_TAB_ID = 'timeline';

/** Attachments and timeline tabs for a templated conversation. */
export const TEMPLATED_CONVERSATION_TAB_IDS = [ATTACHMENTS_TAB_ID, TIMELINE_TAB_ID] as const;

/**
 * Agent Builder's own tabs, always appended to the conversation metadata flyout after
 * the template's tabs.
 */
export const BUILTIN_TAB_IDS = [] as const;

/**
 * EUI flyout `historyKey` shared by the conversation details flyout and every other flyout opened
 * from a full-screen conversation (canvas, trace, tool response, ...). A flyout opened with
 * `session: 'start'` and this key stacks on top of the current one with a Back button; closing any
 * of them closes the whole stack.
 */
export const CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY = Symbol.for(
  'agentBuilder.conversationDetailsFlyout'
);
