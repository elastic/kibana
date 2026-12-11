/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import { createSidebarStore } from '@kbn/core-chrome-sidebar';

export const DISCOVER_SIDEBAR_APP_ID = 'discover' as const;

const DEFAULT_TIME_RANGE = { from: 'now-24h', to: 'now' };

export interface DiscoverSidebarTimeRange {
  from: string;
  to: string;
}

export interface DiscoverSidebarInvestigateParams {
  esql: string;
  timeRange?: DiscoverSidebarTimeRange;
}

export type DiscoverSidebarConditionValue = string | number | boolean;

export interface DiscoverSidebarAddConditionParams {
  field: string;
  value: DiscoverSidebarConditionValue;
  /** Used as `FROM <defaultSource>` when there is no investigation yet */
  defaultSource: string;
}

const quoteField = (field: string) =>
  /^[A-Za-z_@][A-Za-z0-9_.@]*$/.test(field) ? field : `\`${field.replace(/`/g, '``')}\``;

const quoteValue = (value: DiscoverSidebarConditionValue) =>
  typeof value === 'string' ? `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : `${value}`;

/**
 * Adds `| WHERE field == value` to the query. A trailing `| LIMIT n` stays last, so the condition
 * filters the whole source rather than the first n rows.
 */
export const appendWhereClause = (
  esql: string,
  { field, value, defaultSource }: DiscoverSidebarAddConditionParams
): string => {
  const condition = `| WHERE ${quoteField(field)} == ${quoteValue(value)}`;
  const base = esql.trim() || `FROM ${defaultSource}`;
  const limitMatch = base.match(/\|\s*LIMIT\s+\d+\s*$/i);
  if (!limitMatch || limitMatch.index === undefined) {
    return `${base}\n  ${condition}`;
  }
  return `${base.slice(0, limitMatch.index).trimEnd()}\n  ${condition}\n  ${limitMatch[0].trim()}`;
};

/**
 * Persisted (localStorage) state of the Discover sidebar app. `revision` is bumped on every
 * programmatic change so the mounted Discover instance knows it must apply the store to itself;
 * changes made by the user inside Discover are written back without bumping it.
 */
export const discoverSidebarStore = createSidebarStore({
  schema: z.object({
    esql: z.string().default(''),
    timeRange: z
      .object({ from: z.string(), to: z.string() })
      .default(DEFAULT_TIME_RANGE),
    revision: z.number().default(0),
  }),
  actions: (set, get, { open }) => ({
    investigate: ({ esql, timeRange }: DiscoverSidebarInvestigateParams) => {
      set((s) => ({
        esql,
        timeRange: timeRange ?? s.timeRange,
        revision: s.revision + 1,
      }));
      open();
    },
    addCondition: (params: DiscoverSidebarAddConditionParams) => {
      set((s) => ({ esql: appendWhereClause(s.esql, params), revision: s.revision + 1 }));
      open();
    },
    syncFromDiscover: (partial: { esql?: string; timeRange?: DiscoverSidebarTimeRange }) => {
      const current = get();
      if (
        (partial.esql === undefined || partial.esql === current.esql) &&
        (partial.timeRange === undefined ||
          (partial.timeRange.from === current.timeRange.from &&
            partial.timeRange.to === current.timeRange.to))
      ) {
        return;
      }
      set(partial);
    },
  }),
});

export type DiscoverSidebarState = typeof discoverSidebarStore.types.state;
export type DiscoverSidebarActions = typeof discoverSidebarStore.types.actions;
