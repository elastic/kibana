/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The first pass over a newly connected source: it lists what the source knows (teams, services,
 * repositories, incidents) and records it as suggestions and wiki entries for a person to review.
 */

export const SCAN_SOURCES = ['github', 'rootly', 'pagerduty'] as const;
export type ScanSource = (typeof SCAN_SOURCES)[number];

export const isScanSource = (value: unknown): value is ScanSource =>
  typeof value === 'string' && (SCAN_SOURCES as readonly string[]).includes(value);

/** The connector types that start a scan when they are connected. */
export const SCAN_SOURCE_BY_CONNECTOR_TYPE: Readonly<Record<string, ScanSource>> = {
  '.github': 'github',
  '.rootly': 'rootly',
  '.pagerduty_mcp': 'pagerduty',
};

export type ScanState = 'running' | 'done' | 'failed';

/** What a scan has found so far, by kind. Every kind a source does not have stays 0. */
export interface ScanCounts {
  teams: number;
  services: number;
  /** Services found with no owner yet: the ones to nudge people about. */
  services_needing_owner: number;
  repos: number;
  incidents: number;
  escalation_policies: number;
  /** Wiki entries written or refreshed. */
  wiki_pages: number;
}

export const EMPTY_SCAN_COUNTS: ScanCounts = {
  teams: 0,
  services: 0,
  services_needing_owner: 0,
  repos: 0,
  incidents: 0,
  escalation_policies: 0,
  wiki_pages: 0,
};

export interface SourceScanStatus {
  scan_id: string;
  source: ScanSource;
  connector_id: string;
  state: ScanState;
  counts: ScanCounts;
  /** A cap or time limit stopped the scan before it saw everything. */
  truncated: boolean;
  started_at: string;
  finished_at?: string;
  /** A short, plain reason for a failed scan. Never holds a credential. */
  error?: string;
  /** What was left out and why, one short line each. */
  notes?: string[];
}
