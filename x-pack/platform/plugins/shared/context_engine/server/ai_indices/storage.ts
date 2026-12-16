/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { IndexStorageSettings, IStorageClient } from '@kbn/storage-adapter';
import { StorageIndexAdapter, types } from '@kbn/storage-adapter';
import type {
  AiIndexAutomation,
  AiIndexDest,
  AiIndexFeedbackAnalysis,
  AiIndexSource,
  AiIndexTrace,
} from '../../common/http_api/ai_indices';
import type { AiIndexDreamingConfig, DreamingEntities } from '../../common/dreaming';
import type { AiIndexRunAutomations } from '../../common/run_settings_model';
import type { AiIndexAutomationInterval } from './automation_history';
import type { DreamingCursorSource } from '../../common/step_types/dreaming_cursor';

export const aiIndicesIndexName = '.context-engine-ai-indices';

// Only for managed entries: ids are registered in code so they are bounded, and a colon is
// safe because neither a space id nor an AI index id may contain one.
export const buildManagedAiIndexDocId = (spaceId: string, aiIndexId: string): string =>
  `${spaceId}:${aiIndexId}`;

const storageSettings = {
  name: aiIndicesIndexName,
  schema: {
    properties: {
      id: types.keyword({}),
      space: types.keyword({}),
      description: types.text({}),
      managed: types.boolean({}),
      memory_enabled: types.boolean({}),
      date_created: types.date({}),
      date_modified: types.date({}),
      dest: types.object({
        properties: { type: types.keyword({}), value: types.keyword({}) },
      }),
      automations: types.object({
        properties: { type: types.keyword({}), value: types.keyword({}) },
      }),
      // Read back by spend attribution and never queried.
      automation_history: types.object({ enabled: false }),
      sources: types.object({
        properties: { type: types.keyword({}), value: types.keyword({}) },
      }),
      traces: types.object({ properties: { type: types.keyword({}), value: types.keyword({}) } }),
      feedback_analysis: types.object({
        properties: {
          enabled: types.boolean({}),
          agent_id: types.keyword({}),
          schedule: types.object({ properties: { interval: types.keyword({}) } }),
          // `from` holds either date math (`now-30d`) or an ISO date, so it is
          // mapped as a keyword rather than a date.
          signal_time_range: types.object({
            properties: { type: types.keyword({}), from: types.keyword({}) },
          }),
          // Read back and handed to the analysis run, never queried, and long
          // enough to exceed the default `ignore_above`. Indexing it would only
          // cost space and silently drop the longer filters.
          signal_filter: types.keyword({ index: false, doc_values: false }),
          allowed_actions: types.keyword({}),
        },
      }),
      dreaming: types.object({ enabled: false }),
      // Read back and never queried, so it stays unindexed.
      run_automations: types.object({ enabled: false }),
      dreaming_cursors: types.object({ enabled: false }),
    },
  },
} satisfies IndexStorageSettings;

/** Where the last dreaming page of one source stopped. */
export interface StoredDreamingCursor {
  /** ISO 8601 time to read from. */
  from: string;
  /** Tie-breaker within `from`: the id of the last item read. */
  after?: string;
  date_saved: string;
}

interface AiIndexDocumentFields {
  description?: string;
  feedback_analysis?: AiIndexFeedbackAnalysis;
  dreaming?: AiIndexDreamingConfig;
  run_automations?: AiIndexRunAutomations;
  dreaming_cursors?: Partial<Record<DreamingCursorSource, StoredDreamingCursor>>;
  // Optional for backward compatibility with entries written before managed
  // indices existed; absence is treated as unmanaged (`false`) on read.
  managed?: boolean;
  date_created: string;
  date_modified: string;
  dest: AiIndexDest;
  automations: AiIndexAutomation[];
  // Optional for documents written before the history existed; derived on every write.
  automation_history?: AiIndexAutomationInterval[];
  sources: AiIndexSource[];
  // Optional for documents written before traces existed; absence is `[]` on read.
  traces?: AiIndexTrace[];
}

/** A dreaming config as stored; its entities may hold relationship `edges`, dropped on read. */
export type StoredDreamingConfig = Omit<AiIndexDreamingConfig, 'entities'> & {
  entities?:
    | (DreamingEntities & {
        edges?: Array<{
          type: string;
          source: string;
          target: string;
          description?: string;
        }> | null;
      })
    | null;
};

/** What the index may hold: pre-upgrade documents predate `id` and `space`. */
export interface StoredAiIndexDocument extends Omit<AiIndexDocumentFields, 'dreaming'> {
  dreaming?: StoredDreamingConfig;
  memory_enabled?: boolean;
  // The logical id was the ES `_id` before ids became a field.
  id?: string;
  // The space was implicitly default before space support existed.
  space?: string;
}

/** A document with its identity resolved, which is all the service works with. */
export interface AiIndexDocument extends AiIndexDocumentFields {
  id: string;
  space: string;
}

export type AiIndexStorageSettings = typeof storageSettings;

export type AiIndexStorageClient = IStorageClient<AiIndexStorageSettings, StoredAiIndexDocument>;

export const createAiIndexStorageClient = ({
  esClient,
  logger,
}: {
  esClient: ElasticsearchClient;
  logger: Logger;
}): AiIndexStorageClient => {
  const adapter = new StorageIndexAdapter<AiIndexStorageSettings, StoredAiIndexDocument>(
    esClient,
    logger,
    storageSettings
  );
  return adapter.getClient();
};
