/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { NormalisedGroup } from '../../../../../../common/entity_analytics/ai_security/sessions/readers/types';

export interface ReadContext {
  readonly esClient: ElasticsearchClient;
  /** The space. The PoC treats the space ID as the namespace of every source's data stream. */
  readonly namespace: string;
  readonly signal?: AbortSignal;
  readonly onBatchSplit?: () => void;
}

/**
 * One reader per source, behind three steps. A reader keeps its own raw types: nothing outside it
 * sees a source's event shape, and a new source adds a reader and registers it. The page and the
 * summary see only the facts a `NormalisedGroup` carries.
 */
export interface SourceReader<Raw> {
  /** The source this reader reads. */
  readonly source: NormalisedGroup['source'];
  /**
   * Set when this source's native session ID is the `process.ai_agent.session_id` Defend carries on a
   * launch of the tool. Only then does Endpoint's process join attach a launch to this source's group.
   */
  readonly endpointLink?: { readonly agentName: string };
  /** The native IDs of the groups with a record since `since`: the groups that changed. */
  discoverChanged: (context: ReadContext, since: string) => Promise<string[]>;
  /** Every record of these groups, as the source sent them, by native ID. */
  readGroups: (context: ReadContext, nativeIds: readonly string[]) => Promise<Map<string, Raw>>;
  /** Group facts for inventory and the Activity sort, without prompts or commands. */
  readGroupFacts?: (
    context: ReadContext,
    scope: {
      readonly since?: string;
      readonly from?: string;
      readonly to?: string;
      readonly nativeIds: readonly string[];
    }
  ) => Promise<NormalisedGroup[]>;
  /** Resolve a displayed ID when it differs from this source's read key. */
  resolveReadKeys?: (context: ReadContext, nativeId: string) => Promise<string[]>;
  /** One group as facts. Undefined when the group holds nothing to say. */
  normalise: (raw: Raw) => NormalisedGroup | undefined;
}

/** Runs a reader's three steps for the groups that changed and the groups something else names. */
export const readGroups = async <Raw>(
  reader: SourceReader<Raw>,
  context: ReadContext,
  since: string,
  alsoNativeIds: readonly string[] = []
): Promise<{ changedIds: string[]; groups: NormalisedGroup[] }> => {
  const changedIds = await reader.discoverChanged(context, since);
  const raw = await reader.readGroups(context, [...new Set([...changedIds, ...alsoNativeIds])]);
  const groups = [...raw.values()].flatMap((entry) => reader.normalise(entry) ?? []);
  return { changedIds, groups };
};
