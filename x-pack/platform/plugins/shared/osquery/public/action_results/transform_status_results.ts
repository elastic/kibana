/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { DataTableRecord, EsHitRecord } from '@kbn/discover-utils';
import type { ResultEdges } from '../../common/search_strategy';
import { getAgentIdFromFields, getAgentNameFromFields } from '../../common/utils/agent_fields';

interface TransformStatusEdgesOptions {
  edges: ResultEdges;
  agentNameMap: Map<string, string>;
  expired: boolean;
  error?: string;
}

/** Error message of an action response: ECS `error.message`, or the legacy `error` string. */
export const getResponseErrorMessage = (edge: ResultEdges[number]): string | undefined =>
  (edge.fields?.['error.message']?.[0] ?? edge.fields?.error?.[0]) as string | undefined;

function computeStatus(edge: ResultEdges[number], expired: boolean, error?: string): string {
  if (edge.fields?.['error.skipped'] || (error && !edge.fields?.completed_at)) {
    return i18n.translate('xpack.osquery.liveQueryActionResults.table.skippedStatusText', {
      defaultMessage: 'skipped',
    });
  }

  if (!edge.fields?.completed_at) {
    return expired
      ? i18n.translate('xpack.osquery.liveQueryActionResults.table.expiredStatusText', {
          defaultMessage: 'expired',
        })
      : i18n.translate('xpack.osquery.liveQueryActionResults.table.pendingStatusText', {
          defaultMessage: 'pending',
        });
  }

  if (getResponseErrorMessage(edge) !== undefined) {
    return i18n.translate('xpack.osquery.liveQueryActionResults.table.errorStatusText', {
      defaultMessage: 'error',
    });
  }

  return i18n.translate('xpack.osquery.liveQueryActionResults.table.successStatusText', {
    defaultMessage: 'success',
  });
}

export function transformStatusEdgesToRecords({
  edges,
  agentNameMap,
  expired,
  error,
}: TransformStatusEdgesOptions): DataTableRecord[] {
  return edges.map((edge, index) => {
    const agentId = getAgentIdFromFields(edge.fields) ?? '';
    // Fleet only knows agents enrolled in this project, so a response fanned in
    // from a linked project falls back to the hostname on the response doc.
    const agentName = agentNameMap.get(agentId) || getAgentNameFromFields(edge.fields) || agentId;
    const status = computeStatus(edge, expired, error);

    const source = (edge._source ?? {}) as Record<string, unknown>;
    const actionResponse = source.action_response as { osquery?: { count?: number } } | undefined;
    const rowCount = actionResponse?.osquery?.count;

    const errorValue = getResponseErrorMessage(edge);

    const flattened: Record<string, unknown> = {
      status,
      agent_id: agentName,
      'action_response.osquery.count': rowCount ?? '-',
      error: errorValue ?? '',
      _raw_agent_id: agentId,
    };

    return {
      id: edge._id ?? `status-result-${index}`,
      raw: edge as EsHitRecord,
      flattened,
    };
  });
}
