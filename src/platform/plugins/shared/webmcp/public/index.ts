/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PluginInitializerContext } from '@kbn/core-plugins-browser';
import { WebmcpPlugin } from './plugin';

export function plugin(initializerContext: PluginInitializerContext) {
  return new WebmcpPlugin(initializerContext);
}

// Types only. Adopters receive the contract through plugin start deps and
// must never value-import this module (see the engineering plan, P1).
export type { WebmcpStart, WebmcpActivation } from './plugin';
export type {
  ToolDefinition,
  AnyToolDefinition,
  ToolAnnotations,
  ToolAvailability,
  ToolErrorCode,
  ToolEffect,
  ToolResult,
  ToolSuccess,
  ToolFailure,
  ToolOutcome,
  ToolExecutionOptions,
  ToolExample,
  ToolLimits,
  ToolLifecycleEvent,
  RegistrationHandle,
  RegistrationStatus,
  RegistrySnapshot,
  ToolCatalog,
  CatalogEntry,
} from './types';
export type { DefineToolInput } from './define_tool';
export type { ConformanceOptions } from './conformance';
