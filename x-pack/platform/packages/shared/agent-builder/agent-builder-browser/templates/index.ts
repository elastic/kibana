/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type {
  ConversationTemplateTabDefinition,
  ConversationTemplateUIDefinition,
  ConversationTemplateBriefCardRenderProps,
  ConversationTemplateDetailsFlyoutRenderProps,
  ConversationTemplateDetailsFlyoutDescriptor,
  ConversationTemplateDetailsFlyoutModule,
  ConversationTemplateUIContext,
  ConversationTemplateServiceStartContract,
} from './contract';
export {
  ATTACHMENTS_TAB_ID,
  TIMELINE_TAB_ID,
  TEMPLATED_CONVERSATION_TAB_IDS,
  BUILTIN_TAB_IDS,
  CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY,
} from './constants';
