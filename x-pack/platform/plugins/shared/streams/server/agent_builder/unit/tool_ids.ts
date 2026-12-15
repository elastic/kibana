/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { internalNamespaces } from '@kbn/agent-builder-common/base/namespaces';

// Tools for the unit behind the Streams Map. All only read: a design is a draft, never a save.
export const STREAMS_DESIGN_UNIT_TOOL_ID = `${internalNamespaces.streams}.design_unit`;
export const STREAMS_GET_UNIT_TOOL_ID = `${internalNamespaces.streams}.get_unit`;
export const STREAMS_GET_UNIT_STATS_TOOL_ID = `${internalNamespaces.streams}.get_unit_stats`;

export const STREAMS_UNIT_TOOL_IDS = [
  STREAMS_DESIGN_UNIT_TOOL_ID,
  STREAMS_GET_UNIT_TOOL_ID,
  STREAMS_GET_UNIT_STATS_TOOL_ID,
] as const;

export const STREAMS_UNIT_SKILL_ID = 'streams-map-pipelines';
