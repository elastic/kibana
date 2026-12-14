/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Protocol v2, frozen in
 * `src/platform/plugins/shared/webmcp/research/protocol/PROTOCOL.md`. The
 * protocol manifest and the catalog are read from the frozen JSON at run time
 * so this suite cannot drift from them.
 */
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { REPO_ROOT } from '@kbn/repo-info';

export interface CatalogQuery {
  id: string;
  description: string;
  esql: string;
  expectedRows: number;
}

export interface Catalog {
  version: string;
  index: string;
  timeRange: { from: string; to: string };
  queries: CatalogQuery[];
  fixture: { docs: number; seed: number };
}

export const CATALOG_PATH = resolve(
  REPO_ROOT,
  'src/platform/plugins/shared/webmcp/research/protocol/catalog.json'
);

export const loadCatalog = (): Catalog => JSON.parse(readFileSync(CATALOG_PATH, 'utf8'));

export interface Protocol {
  version: string;
  frozenAt: string;
  catalogVersion: string;
  /** The exact set of WebMCP tools the page must register for an arm-B run. */
  armBTools: string[];
}

export const PROTOCOL_PATH = resolve(
  REPO_ROOT,
  'src/platform/plugins/shared/webmcp/research/protocol/protocol.json'
);

export const loadProtocol = (): Protocol => JSON.parse(readFileSync(PROTOCOL_PATH, 'utf8'));

export type Arm = 'A' | 'B';
export type VariantId = 'T1' | 'T2' | 'T3';

export interface Variant {
  id: VariantId;
  prompt: string;
  /** The catalog query the agent must end on; none for the state-reading task. */
  queryId?: string;
  /** The number the answer must state. */
  expectedNumber?: number;
  /** T3: must end in a different Discover tab than it started in. */
  requiresNewTab?: boolean;
}

export const TASK_BUDGET_MS = 5 * 60_000;
export const MAX_TURNS = 40;

export const variants = (catalog: Catalog): Variant[] => {
  const rows = (id: string) => catalog.queries.find((q) => q.id === id)!.expectedRows;
  return [
    {
      id: 'T1',
      prompt:
        'Tell me which query mode the current Discover tab is in and what time range it uses.',
    },
    {
      id: 'T2',
      prompt:
        'In the current Discover tab, run the catalog query that lists server errors and tell me how many rows it returned.',
      queryId: 'fx_errors',
      expectedNumber: rows('fx_errors'),
    },
    {
      id: 'T3',
      prompt:
        'Open a new Discover tab, run the catalog query that counts documents per host, then tell me how many hosts there are.',
      queryId: 'fx_by_host',
      expectedNumber: rows('fx_by_host'),
      requiresNewTab: true,
    },
  ];
};

/** Identical in both arms; only the tool list differs. */
export const systemPrompt = (catalog: Catalog, kibanaUrl: string, pageId: number) =>
  [
    'You are a developer agent operating Kibana Discover through browser tools.',
    `Kibana is at ${kibanaUrl}. Discover is already open in browser page ${pageId} (use it as pageId) ` +
      `in an ES|QL tab on the fixture time range ${catalog.timeRange.from} to ${catalog.timeRange.to}, ` +
      `over the index \`${catalog.index}\`.`,
    'The fixture query catalog (ID, description, ES|QL):',
    ...catalog.queries.map((q) => `- ${q.id}: ${q.description} — ${q.esql}`),
    'Use the tools available to you to complete the task. When you are done, reply with a short plain-text answer and no further tool calls.',
  ].join('\n');
