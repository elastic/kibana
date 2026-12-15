/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// TEMPORARY (#2080): the replay's one rule for which linked ids are nodes; remove with its callers.

import type { Logger } from '@kbn/core/server';
import type { IDependencyMap } from '../../../common/dependency_map';
import type { DetectionSignal } from '../../../common/detection_signal';
import { KEY_SEPARATOR } from '../../lib/dependency_map/constants';
import { getErrorMessage } from '../../lib/errors/get_error_message';
import { getLinkedNodes } from '../../lib/triage/joins/get_nodes';

/** The linked nodes of each signal by `group_hash`: its linked ids that the topology has. */
export type NodesByGroup = ReadonlyMap<string, string[]>;

/**
 * A linked id is a feature id, not always a topology node name. An id is kept unless the topology
 * says it has no node of that name; an unreadable topology keeps every id. Join scoring and the
 * dependency view both read their nodes from here, so they never disagree.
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
  const known = new Map<string, Promise<boolean>>();
  const isInTopology = ({ node, sourceId }: { node: string; sourceId: string }) => {
    const key = `${sourceId}${KEY_SEPARATOR}${node}`;
    const cached = known.get(key);
    if (cached) {
      return cached;
    }
    const read = dependencyMap
      .edgesOf({ service: node, sourceId })
      .then(({ in_topology: inTopology }) => inTopology !== false)
      .catch((error) => {
        logger.warn(`Could not look up "${node}" in the topology: ${getErrorMessage(error)}`);
        return true;
      });
    known.set(key, read);
    return read;
  };

  const entries = await Promise.all(
    signals.map(async ({ group_hash: groupHash, data }): Promise<[string, string[]]> => {
      const sourceId = data.source_id ?? '';
      const linked = getLinkedNodes(data.details);
      const kept = await Promise.all(linked.map((node) => isInTopology({ node, sourceId })));
      return [groupHash, linked.filter((_, index) => kept[index])];
    })
  );
  return new Map(entries);
};
