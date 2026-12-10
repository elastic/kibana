/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import type { FortigateBody } from './client';
import {
  encodeSegment,
  fgRequest,
  firstResult,
  isDuplicateError,
  isHttpNotFound,
  requireObjectName,
  toEnvelope,
} from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import { BlockUrlInputSchema } from './urlfilter_types';
import type { BlockUrlInput } from './urlfilter_types';

interface UrlFilterEntry {
  id?: number;
  url?: string;
  type?: string;
  action?: string;
  status?: string;
  [key: string]: unknown;
}

const vdomLabel = (vdom?: string): string => vdom ?? 'the default virtual domain';

/**
 * Reads the URL filter table a web filter profile is bound to. The binding is the integer
 * field `web.urlfilter-table`; 0 means no table is bound. The connector never creates a table
 * and never changes a profile, so an unbound profile ends the action with what to do instead.
 */
const resolveTableFromProfile = async (
  ctx: ActionContext,
  profileName: string,
  vdom?: string
): Promise<number> => {
  const name = requireObjectName(profileName, 'Web filter profile name', 35);
  let profile: Record<string, unknown> | undefined;
  try {
    profile = firstResult(
      await fgRequest(ctx, {
        action: 'blockUrl',
        method: 'GET',
        path: `/cmdb/webfilter/profile/${encodeSegment(name)}`,
        vdom,
      })
    );
  } catch (error) {
    if (isHttpNotFound(error)) {
      throw new Error(`Web filter profile "${name}" does not exist in ${vdomLabel(vdom)}.`);
    }
    throw error;
  }
  const web = (profile?.web ?? {}) as Record<string, unknown>;
  const tableId = web['urlfilter-table'];
  if (typeof tableId !== 'number' || tableId === 0) {
    throw new Error(
      `Web filter profile "${name}" has no URL filter table bound to it (web.urlfilter-table is ${
        tableId ?? 'not set'
      }). Create a URL filter table on the unit and bind it to the profile, then run this action again: the connector never creates or binds a table.`
    );
  }
  return tableId;
};

const readTable = async (
  ctx: ActionContext,
  tableId: number,
  vdom?: string
): Promise<{ entries: UrlFilterEntry[]; body: FortigateBody }> => {
  try {
    const body = await fgRequest(ctx, {
      action: 'blockUrl',
      method: 'GET',
      path: `/cmdb/webfilter/urlfilter/${encodeSegment(String(tableId))}`,
      vdom,
    });
    const table = firstResult(body);
    const entries = Array.isArray(table?.entries) ? (table?.entries as UrlFilterEntry[]) : [];
    return { entries, body };
  } catch (error) {
    if (isHttpNotFound(error)) {
      throw new Error(
        `URL filter table ${tableId} does not exist in ${vdomLabel(
          vdom
        )}. List the tables with listUrlFilterEntries and use an existing id.`
      );
    }
    throw error;
  }
};

const findEntry = (entries: UrlFilterEntry[], url: string): UrlFilterEntry | undefined =>
  entries.find((entry) => typeof entry.url === 'string' && entry.url === url);

/**
 * Only an enabled block entry of the requested match type blocks what was asked: an allow,
 * exempt, monitor or disabled entry does not, and a simple, regex or wildcard entry with the
 * same text matches different traffic.
 */
const entryBlocks = (entry: UrlFilterEntry, matchType: string): boolean =>
  (entry as { type?: unknown }).type === matchType &&
  (entry as { action?: unknown }).action === 'block' &&
  (entry as { status?: unknown }).status === 'enable';

const describeEntry = (entry: UrlFilterEntry): string =>
  `type "${String((entry as { type?: unknown }).type ?? 'unset')}", action "${String(
    (entry as { action?: unknown }).action ?? 'unset'
  )}" and status "${String((entry as { status?: unknown }).status ?? 'unset')}"`;

const conflictError = (tableId: number, url: string, entry: UrlFilterEntry): Error =>
  new Error(
    `URL filter table ${tableId} already holds an entry for "${url}" (entry id ${
      typeof entry.id === 'number' ? entry.id : 'unknown'
    }) with ${describeEntry(
      entry
    )}. Only an enabled block entry of the requested match type counts as blocked, and the connector never changes an existing entry: correct or remove that entry on the unit, then run this action again.`
  );

export const urlFilterActions: ConnectorSpec['actions'] = {
  blockUrl: {
    isTool: true,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.blockUrl,
    input: BlockUrlInputSchema,
    handler: async (ctx, input: BlockUrlInput) => {
      const url = input.url.trim();
      if (url === '') {
        throw new Error('url must not be blank; no request was sent.');
      }
      const tableId =
        input.urlFilterId ??
        (await resolveTableFromProfile(ctx, input.profileName as string, input.vdom));

      const matchType = input.matchType ?? 'simple';
      const before = await readTable(ctx, tableId, input.vdom);
      const existing = findEntry(before.entries, url);
      if (existing && !entryBlocks(existing, matchType)) {
        throw conflictError(tableId, url, existing);
      }
      if (existing) {
        return {
          urlFilterId: tableId,
          url,
          entryId: typeof existing.id === 'number' ? existing.id : null,
          alreadyBlocked: true,
          verified: true,
          entryCount: before.entries.length,
          ...toEnvelope(before.body),
        };
      }

      let alreadyBlocked = false;
      try {
        await fgRequest(ctx, {
          action: 'blockUrl',
          method: 'POST',
          path: `/cmdb/webfilter/urlfilter/${encodeSegment(String(tableId))}/entries`,
          body: {
            url,
            type: matchType,
            action: 'block',
            status: 'enable',
          },
          vdom: input.vdom,
        });
      } catch (error) {
        if (!isDuplicateError(error)) throw error;
        alreadyBlocked = true;
      }

      const after = await readTable(ctx, tableId, input.vdom);
      const entry = findEntry(after.entries, url);
      // A duplicate answer means another writer added an entry for the URL meanwhile; it counts
      // as blocked only under the same rule as the check before the write.
      if (alreadyBlocked && entry && !entryBlocks(entry, matchType)) {
        throw conflictError(tableId, url, entry);
      }
      return {
        urlFilterId: tableId,
        url,
        entryId: typeof entry?.id === 'number' ? entry.id : null,
        alreadyBlocked,
        verified: entry !== undefined && entryBlocks(entry, matchType),
        entryCount: after.entries.length,
        ...toEnvelope(after.body),
      };
    },
  },
};
