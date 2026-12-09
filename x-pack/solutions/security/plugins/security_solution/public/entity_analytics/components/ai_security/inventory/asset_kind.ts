/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { AgentGroupRow } from '../types';

/** The kinds of AI asset the product requirements name. */
export type AssetKind = 'deployment' | 'runtime_instance' | 'process' | 'mcp_server';

/**
 * The kind of asset a row is, read from what its source can identify. This is a reading of the
 * requirements' words, not a rule they state: a vendor agent ID names a deployment, a tool used through
 * an account is a runtime instance, a tool Elastic Defend saw on a machine with no account is a
 * process, and a connection of an MCP bridge is an MCP server. A definition needs a source that
 * lists them, and none of the readers does yet.
 */
export const getAssetKind = (row: Pick<AgentGroupRow, 'kind' | 'counts'>): AssetKind => {
  const kinds = Object.keys(row.counts).filter(
    (kind) => (row.counts as Record<string, number>)[kind] > 0
  );
  if (kinds.length === 1 && kinds[0] === 'mcp_connection') return 'mcp_server';
  if (row.kind === 'hosted') return 'deployment';
  if (row.kind === 'account') return 'runtime_instance';
  return 'process';
};

const ID = 'xpack.securitySolution.entityAnalytics.aiSecurity.assetKind';

export const ASSET_KIND_LABEL: Readonly<Record<AssetKind, string>> = {
  deployment: i18n.translate(`${ID}.deployment`, { defaultMessage: 'Deployment' }),
  runtime_instance: i18n.translate(`${ID}.runtimeInstance`, { defaultMessage: 'Runtime instance' }),
  process: i18n.translate(`${ID}.process`, { defaultMessage: 'Process' }),
  mcp_server: i18n.translate(`${ID}.mcpServer`, { defaultMessage: 'MCP server' }),
};

export const ASSET_KIND_PLURAL = (kind: AssetKind, count: number): string =>
  ({
    deployment: i18n.translate(`${ID}.deploymentCount`, {
      defaultMessage: '{count, plural, one {# deployment} other {# deployments}}',
      values: { count },
    }),
    runtime_instance: i18n.translate(`${ID}.runtimeInstanceCount`, {
      defaultMessage: '{count, plural, one {# runtime instance} other {# runtime instances}}',
      values: { count },
    }),
    process: i18n.translate(`${ID}.processCount`, {
      defaultMessage: '{count, plural, one {# process} other {# processes}}',
      values: { count },
    }),
    mcp_server: i18n.translate(`${ID}.mcpServerCount`, {
      defaultMessage: '{count, plural, one {# MCP server} other {# MCP servers}}',
      values: { count },
    }),
  })[kind];

export const countByAssetKind = (
  rows: ReadonlyArray<Pick<AgentGroupRow, 'kind' | 'counts'>>
): Array<{ kind: AssetKind; count: number }> => {
  const counts = new Map<AssetKind, number>();
  rows.forEach((row) => {
    const kind = getAssetKind(row);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  });
  return (['runtime_instance', 'deployment', 'process', 'mcp_server'] as const)
    .filter((kind) => counts.has(kind))
    .map((kind) => ({ kind, count: counts.get(kind) ?? 0 }));
};
