/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { IDependencyMap } from '../../../../common/dependency_map';
import type { DetectionSignal } from '../../../../common/detection_signal';
import { getErrorMessage } from '../../errors/get_error_message';
import { getLinkedNodes } from './get_nodes';

/** The linked nodes of each signal by `group_hash`: its linked ids that the topology has. */
export type NodesByGroup = ReadonlyMap<string, string[]>;

/**
 * Keeps a linked id unless the topology says it has no such node; a failed lookup keeps it. Pass a
 * memoized map (`memoizeDependencyMap`) so a node shared by signals is looked up once.
 */
export const resolveNodes = async ({
  signals,
  dependencyMap,
  logger,
}: {
  signals: DetectionSignal[];
  dependencyMap: IDependencyMap;
  logger: Logger;
}): Promise<NodesByGroup> => {
  const isInTopology = async ({ node, sourceId }: { node: string; sourceId: string }) => {
    try {
      const { in_topology: inTopology } = await dependencyMap.edgesOf({ service: node, sourceId });
      return inTopology !== false;
    } catch (error) {
      logger.warn(`Could not look up "${node}" in the topology: ${getErrorMessage(error)}`);
      return true;
    }
  };

  const entries = await Promise.all(
    signals.map(async ({ group_hash: groupHash, data }): Promise<[string, string[]]> => {
      const { source_id: sourceId } = data;
      if (!sourceId) {
        return [groupHash, []];
      }
      const linked = getLinkedNodes(data.details);
      const kept = await Promise.all(linked.map((node) => isInTopology({ node, sourceId })));
      return [groupHash, linked.filter((_, index) => kept[index])];
    })
  );
  return new Map(entries);
};
