/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginSetupDependencies } from '../types';

import { textNoteEventType } from './text_note';
import { connectorPushedEventType } from './connector_pushed';

export const registerConversationEventTypes = ({
  setupDeps,
}: {
  setupDeps: PluginSetupDependencies;
}) => {
  const {
    agentBuilder: { conversationEvents },
  } = setupDeps;

  conversationEvents.register(textNoteEventType);
  conversationEvents.register(connectorPushedEventType);
};
