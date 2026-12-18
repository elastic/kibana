/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { withSpan } from '@kbn/apm-utils';
import type { ActionResult, ActionsClient, InMemoryConnector } from '@kbn/actions-plugin/server';
import type { Logger, SavedObjectsFindResult } from '@kbn/core/server';
import { injectReferencesIntoActions } from '../common/inject_references';
import type { RawRule } from '../../types';

export type ConnectorsById = Map<string, ActionResult | InMemoryConnector>;

interface RuleActionsData {
  actions?: Array<{ id: string }>;
  systemActions?: Array<{ id: string }>;
}

/**
 * Prefetch connectors once for bulk operations.
 *
 * Without this, each rule would look up connectors on its own — e.g. 1000 rules
 * sharing one connector means 1000 identical getBulk calls.
 *
 * This unions every action / system-action ID in the batch, calls getBulk once,
 * and returns a shared ConnectorsById map.
 *
 * No IDs → empty Map. Fetch failure → undefined (callers fall back per rule).
 */
export async function prefetchConnectors(
  actionsClient: Pick<ActionsClient, 'getBulk'>,
  rules: RuleActionsData[],
  logger: Logger
): Promise<ConnectorsById | undefined> {
  const unionIds = new Set<string>();
  for (const rule of rules) {
    for (const action of rule.actions ?? []) {
      unionIds.add(action.id);
    }
    for (const action of rule.systemActions ?? []) {
      unionIds.add(action.id);
    }
  }
  if (unionIds.size === 0) {
    return new Map();
  }

  try {
    const results = await withSpan({ name: 'actionsClient.getBulk', type: 'actions' }, () =>
      actionsClient.getBulk({ ids: [...unionIds], throwIfSystemAction: false })
    );
    return new Map(results.map((r) => [r.id, r]));
  } catch (err) {
    // Log warning. If this becomes a common occurrence we should consider retrying per connector,
    // which will still end up cheaper than skipping prefetch and letting actionsClient.getBulk()
    // be performed per rule.
    logger.warn(
      `Failed to prefetch ${unionIds.size} connectors for ${rules.length} rules in bulk rule operation. ${err}`
    );
    return undefined;
  }
}

/**
 * Returns the actions of a stored rule with their connector `id`, so a page of rules can be
 * handed to `prefetchConnectors`.
 *
 * A stored action only has an `actionRef` (e.g. `action_0`). The connector ID lives in the
 * rule's `references`, or is encoded in the `actionRef` itself for preconfigured and system
 * connectors, so the raw rule can't be passed to `prefetchConnectors` as is.
 *
 * A rule with a dangling reference yields no actions instead of throwing, so one corrupt
 * rule can't fail the prefetch for the whole page. The same error is still thrown, and
 * reported against that rule, when the rule itself is processed.
 */
export const getActionIds = ({
  id,
  attributes,
  references,
}: SavedObjectsFindResult<RawRule>): Array<{ id: string }> => {
  try {
    return injectReferencesIntoActions(id, attributes.actions ?? [], references ?? []);
  } catch {
    return [];
  }
};

/**
 * Do we have connectors for these IDs in the prefetched map?
 * If every ID is present, returns those connectors as an array; otherwise returns
 * undefined so the caller can fetch via the actions client. Lookup only — never fetches.
 *
 * Many call sites never prefetch — they pass no map. This is the seam between the
 * batch-prefetch path and the ordinary per-call path, so both work through the same helper.
 */
export function getConnectorsForIds(
  connectorsById: ConnectorsById | undefined,
  ids: string[]
): Array<ActionResult | InMemoryConnector> | undefined {
  if (!connectorsById || !ids.every((id) => connectorsById.has(id))) {
    return undefined;
  }
  return ids.map((id) => connectorsById.get(id)!);
}
