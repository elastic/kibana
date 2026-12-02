/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { claudeCodeAdapter } from './claude_code';
import { cursorAdapter } from './cursor';
import type { VendorAdapter } from './types';

export { claudeCodeAdapter, cursorAdapter };
export type { TelemetryEvent, TelemetrySummary, VendorAdapter } from './types';
export {
  isSetupProcess,
  SETUP_ARG_MARKER,
  SETUP_COMMAND_MARKERS,
  SETUP_PROCESS_NAMES,
} from './startup_noise';

/** One adapter per tool, by `process.ai_agent.name`. A tool with no adapter has no sessions. */
export const VENDOR_ADAPTERS: Readonly<Record<string, VendorAdapter>> = {
  claude_code: claudeCodeAdapter,
  cursor: cursorAdapter,
};

export const getVendorAdapter = (name: string): VendorAdapter | undefined => VENDOR_ADAPTERS[name];
