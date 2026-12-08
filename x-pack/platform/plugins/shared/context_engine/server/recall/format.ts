/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { stringify } from 'yaml';
import type { AiIndexRecallResult, RecallResult } from '@kbn/context-engine-common';

const YAML_STRINGIFY_OPTIONS = {
  lineWidth: 0,
  aliasDuplicateObjects: false,
} as const;

const normalizeRecallResult = (result: RecallResult): RecallResult => {
  if (result.source === 'session_memory') {
    const { id, session_id: sessionId, source, date, content, attributes } = result;
    return {
      id,
      session_id: sessionId,
      source,
      date,
      content,
      ...(attributes !== undefined ? { attributes } : {}),
    };
  }
  if (result.source === 'session_events') {
    const { id, session_id: sessionId, source, date, role, content } = result;
    return {
      id,
      session_id: sessionId,
      source,
      date,
      role,
      content,
    };
  }
  const aiResult: AiIndexRecallResult = result;
  const { id, source, date, content, attributes } = aiResult;
  return {
    id,
    source,
    ...(date !== undefined ? { date } : {}),
    content,
    ...(attributes !== undefined ? { attributes } : {}),
  };
};

export const formatRecallResultAsYaml = (result: RecallResult): string =>
  stringify(normalizeRecallResult(result), YAML_STRINGIFY_OPTIONS);

export const formatRecallResultsAsYaml = (results: readonly RecallResult[]): string =>
  stringify({ results: results.map(normalizeRecallResult) }, YAML_STRINGIFY_OPTIONS);
