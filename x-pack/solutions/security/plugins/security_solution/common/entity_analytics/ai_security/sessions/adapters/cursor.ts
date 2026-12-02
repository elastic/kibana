/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hasPermissionBypass, parseHeadlessPrompt } from '../../activity/session_rules';
import { isSetupProcess, WRAPPER_NAMES } from './startup_noise';
import type { VendorAdapter } from './types';

/**
 * Cursor sends no session ID to Defend and no telemetry to Elastic, so a Cursor session is one
 * Defend launch with a start, an end, a machine and the commands it ran.
 */
export const cursorAdapter: VendorAdapter = {
  name: 'cursor',
  hasDefendSessionId: false,
  isHeadless: (root) => parseHeadlessPrompt(root.args, root.commandLine).isHeadless,
  hasPermissionPromptsOff: (root) => hasPermissionBypass('cursor', root),
  isStartupNoise: isSetupProcess,
  isWrapper: ({ name }) => !!name && WRAPPER_NAMES.has(name.toLowerCase()),
  summariseTelemetry: () => ({
    prompts: 0,
    toolCalls: 0,
    commands: [],
    permissionPromptsOff: false,
    requests: 0,
    models: [],
    inputTokens: 0,
    outputTokens: 0,
  }),
};
