/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

let enabled = false;

/** Records `xpack.agentBuilder.templatedConversations.enabled` once plugin setup has read config. */
export const setTemplatedConversationsEnabled = (value: boolean): void => {
  enabled = value;
};

export const isTemplatedConversationsEnabled = (): boolean => enabled;
