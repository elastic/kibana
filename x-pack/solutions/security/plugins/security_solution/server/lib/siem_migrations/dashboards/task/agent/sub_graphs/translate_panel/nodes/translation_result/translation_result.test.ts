/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { getTranslationResultNode } from './translation_result';
import { MISSING_INDEX_PATTERN_PLACEHOLDER } from '../../../../../../../common/constants';
import { TRANSLATION_INDEX_PATTERN } from '../../../../constants';
import { MigrationTranslationResult } from '../../../../../../../../../../common/siem_migrations/constants';
import type { TranslateDashboardPanelState } from '../../types';

const baseState = {
  parsed_panel: {
    id: 'panel-1',
    title: 'Test Panel',
    query: 'index=main | stats count',
    viz_type: 'table',
    position: { x: 0, y: 0, w: 24, h: 16 },
  },
  validation_errors: { retries_left: 0 },
  esql_query_columns: [{ name: 'count', type: 'long' }],
} as unknown as TranslateDashboardPanelState;

describe('getTranslationResultNode', () => {
  const logger = loggerMock.create();

  it('should replace TRANSLATION_INDEX_PATTERN with MISSING_INDEX_PATTERN_PLACEHOLDER when index_pattern is missing', async () => {
    const node = getTranslationResultNode({ logger });
    const esqlQuery = `FROM ${TRANSLATION_INDEX_PATTERN}\n| STATS count = COUNT(*) BY process.name`;
    const state = { ...baseState, esql_query: esqlQuery, index_pattern: undefined };

    const result = await node(state, {});

    expect(result.translation_result).toBe(MigrationTranslationResult.PARTIAL);
    expect(result.comments).toBeDefined();
    for (const comment of result.comments!) {
      expect(comment.message).toContain(MISSING_INDEX_PATTERN_PLACEHOLDER);
      expect(comment.message).not.toContain(TRANSLATION_INDEX_PATTERN);
    }
  });

  it('should replace TRANSLATION_INDEX_PATTERN with MISSING_INDEX_PATTERN_PLACEHOLDER when index_pattern is the placeholder', async () => {
    const node = getTranslationResultNode({ logger });
    const esqlQuery = `FROM ${TRANSLATION_INDEX_PATTERN}\n| STATS count = COUNT(*) BY process.name`;
    const state = {
      ...baseState,
      esql_query: esqlQuery,
      index_pattern: MISSING_INDEX_PATTERN_PLACEHOLDER,
    };

    const result = await node(state, {});

    expect(result.translation_result).toBe(MigrationTranslationResult.PARTIAL);
    expect(result.comments).toBeDefined();
    for (const comment of result.comments!) {
      expect(comment.message).toContain(MISSING_INDEX_PATTERN_PLACEHOLDER);
      expect(comment.message).not.toContain(TRANSLATION_INDEX_PATTERN);
    }
  });

  it('should not replace index pattern in query when a real index is provided', async () => {
    const node = getTranslationResultNode({ logger });
    const esqlQuery = `FROM logs-test-*\n| STATS count = COUNT(*) BY process.name`;
    const state = { ...baseState, esql_query: esqlQuery, index_pattern: 'logs-test-*' };

    const result = await node(state, {});

    expect(result.translation_result).toBe(MigrationTranslationResult.FULL);
    expect(result.comments).toBeDefined();
    for (const comment of result.comments!) {
      expect(comment.message).toContain('logs-test-*');
      expect(comment.message).not.toContain(MISSING_INDEX_PATTERN_PLACEHOLDER);
    }
  });

  it('turns an invalid Lens config into a markdown panel carrying the error', async () => {
    const node = getTranslationResultNode({ logger });
    const state = {
      ...baseState,
      parsed_panel: {
        ...baseState.parsed_panel,
        title: 'Failed Treemap',
        viz_type: 'treemap',
      },
      esql_query: 'FROM logs-* | STATS count = COUNT(*) BY source, user, dest, host',
      index_pattern: 'logs-*',
      esql_query_columns: [
        { name: 'count', type: 'long' },
        { name: 'source', type: 'keyword' },
        { name: 'user', type: 'keyword' },
        { name: 'dest', type: 'keyword' },
        { name: 'host', type: 'keyword' },
      ],
    } as TranslateDashboardPanelState;

    const result = await node(state, {});

    expect(result.translation_result).toBe(MigrationTranslationResult.PARTIAL);
    expect(result.elastic_panel).toMatchObject({
      id: 'panel-1',
      type: 'markdown',
      grid: { x: 0, y: 0, w: 24, h: 16 },
      config: { title: 'Failed Treemap' },
    });
    if (result.elastic_panel?.type !== 'markdown') {
      throw new Error('Expected a markdown panel');
    }
    expect(result.elastic_panel.config.content).toContain('Failed Treemap');
    expect(result.elastic_panel.config.content).toContain(
      'The number of non-collapsed group_by dimensions must not exceed 2'
    );
  });
});
