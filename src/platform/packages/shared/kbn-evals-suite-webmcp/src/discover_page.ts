/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Setup and inspection of the Discover page through the MCP session. The
 * inspection reads Discover's own URL state, which is the independent
 * evidence the oracle uses; it never reads the tools' return values.
 */
import type { McpSession } from './mcp_session';
import type { Catalog } from './protocol';

export interface PageState {
  path: string;
  esql: string | undefined;
  tabId: string | undefined;
}

const READ_STATE = `() => {
  const hash = decodeURIComponent(location.hash);
  const esql = hash.match(/query:\\(esql:'((?:[^']|'')*)'\\)/)?.[1]?.replace(/''/g, "'");
  const tabId = hash.match(/_tab=\\(tabId:'?([0-9a-f-]+)/)?.[1];
  return { path: location.pathname, esql, tabId };
}`;

export const discoverUrl = (kibanaUrl: string, catalog: Catalog) =>
  `${kibanaUrl.replace(/\/$/, '')}/app/discover#/?_a=(query:(esql:'FROM%20${catalog.index}'))` +
  `&_g=(time:(from:'${catalog.timeRange.from}',to:'${catalog.timeRange.to}'))`;

/**
 * Basic login through the page. Scout's stateful config names its basic
 * provider `cloud-basic`; a plain dev server names it `basic`. Try both.
 */
export async function login(
  mcp: McpSession,
  pageId: number,
  auth: { username: string; password: string }
) {
  const statuses = await mcp.evaluate<number[]>(
    pageId,
    `async () => {
      const statuses = [];
      for (const providerName of ['cloud-basic', 'basic']) {
        const response = await fetch('/internal/security/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'kbn-xsrf': 'evals', 'x-elastic-internal-origin': 'Kibana' },
          body: JSON.stringify({ providerType: 'basic', providerName, currentURL: location.href, params: ${JSON.stringify(
            auth
          )} }),
        });
        statuses.push(response.status);
        if (response.ok) break;
      }
      return statuses;
    }`
  );
  if (!statuses.some((status) => status === 200 || status === 204)) {
    throw new Error(`login failed: ${statuses.join(', ')}`);
  }
}

/** Close everything but one page, log in, open a fresh ES|QL Discover tab on the fixture range. */
export async function openFreshDiscover(
  mcp: McpSession,
  kibanaUrl: string,
  auth: { username: string; password: string },
  catalog: Catalog
): Promise<{ pageId: number; start: PageState }> {
  const ids = await mcp.pageIds();
  for (const id of ids.slice(1)) await mcp.call('close_page', { pageId: id });
  let pageId = ids[0];
  if (pageId === undefined) {
    const { text } = await mcp.call('new_page', { url: 'about:blank' });
    pageId = Number(text.match(/^(\d+): .*\[selected\]/m)?.[1]);
  }
  await mcp.call('navigate_page', {
    pageId,
    type: 'url',
    url: `${kibanaUrl.replace(/\/$/, '')}/login?auth_provider_hint=basic`,
  });
  await login(mcp, pageId, auth);
  await mcp.call('navigate_page', { pageId, type: 'url', url: discoverUrl(kibanaUrl, catalog) });
  await mcp.call('wait_for', { pageId, text: ['Discover'], timeout: 60_000 });
  // Wait for Discover's post-mount URL rewrite so the start tab id is final.
  for (let attempt = 0; attempt < 40; attempt++) {
    const state = await mcp.evaluate<PageState>(pageId, READ_STATE).catch(() => undefined);
    if (state?.tabId) return { pageId, start: state };
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Discover did not settle');
}

export const readPageState = (mcp: McpSession, pageId: number) =>
  mcp.evaluate<PageState>(pageId, READ_STATE);

/**
 * Names of the WebMCP tools the page has registered, read from the page's own
 * API outside the task clock. Used to check an arm-B run against the frozen
 * protocol manifest before the agent starts.
 */
export const registeredWebmcpTools = (mcp: McpSession, pageId: number) =>
  mcp.evaluate<string[]>(
    pageId,
    `async () => {
      const mc = document.modelContext;
      if (!mc || typeof mc.getTools !== 'function') return [];
      return (await mc.getTools()).map((t) => t.name);
    }`
  );
