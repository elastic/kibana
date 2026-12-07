/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationToolCall } from '../decision_trees/accessed_trees';

/** A page records at most this many sources; the most recently added ones are kept. */
export const MAX_WIKI_SOURCES = 12;

/** Connector ids are Kibana saved-object ids or slugs; anything else is not worth recording. */
const SOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;

/** Tools that read an external service without going through a connector id in their params. */
const SOURCE_BY_TOOL_ID: Readonly<Record<string, string>> = {
  'platform.nightshift.slack_read': 'slack',
};

const asList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

/** The ids already stored with the incoming ones added, without repeats, capped. */
export const mergeSources = (
  existing: readonly string[] | undefined,
  incoming: readonly string[] | undefined
): string[] =>
  [...new Set([...asList(existing), ...asList(incoming)].filter((id) => SOURCE_ID.test(id)))].slice(
    -MAX_WIKI_SOURCES
  );

/** The connectors a round actually used, from the connector id of each of its tool calls. */
export const connectorIdsFromToolCalls = (
  toolCalls: readonly InvestigationToolCall[]
): string[] => {
  const ids: string[] = [];
  for (const { tool_id: toolId, params } of toolCalls) {
    const connectorId = params?.connector_id;
    if (typeof connectorId === 'string') {
      ids.push(connectorId);
    }
    const byTool = toolId === undefined ? undefined : SOURCE_BY_TOOL_ID[toolId];
    if (byTool) {
      ids.push(byTool);
    }
  }
  return mergeSources(undefined, ids);
};
