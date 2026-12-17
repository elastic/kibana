/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VersionedAttachment } from '@kbn/agent-builder-common';
import type { HuntCoordinatorCoreResult } from '../hunt_coordinator';
import { buildSseData, buildUnconfirmedSseData, type SseEntry } from './sse_mapper';

type Behavior = NonNullable<HuntCoordinatorCoreResult['tier2']>['behaviors'][number];
type Tier1 = HuntCoordinatorCoreResult['tier1'];

/** The match's technique, whose query matched rows that nothing ties to the report. */
export const MATCH_TECHNIQUE_ID = 'T1543.002';
const CONFIRMED_TECHNIQUE_ID = 'T1078.004';

/** Extraction numbers on the match. No surface may print them for its rows. */
export const MATCH_EXTRACTION_CONFIDENCE = 0.93;
export const MATCH_EXTRACTION_SEVERITY = 'critical';

/** Names that only the match's rows carry, so a confirmed field holding one is a leak. */
export const MATCH_HOST = 'match-host-1';
export const MATCH_USER = 'match-user-1';

const TIME_RANGE = { from: '2026-07-30T13:00:00.000Z', to: '2026-07-30T15:00:00.000Z' };
const PROCESS_INDEX = '.ds-logs-endpoint.events.process-default-2026.07.30-000001';

export const matchBehavior = (over: Partial<Behavior> = {}): Behavior => ({
  technique_id: MATCH_TECHNIQUE_ID,
  evidence_quote: 'installs a systemd service for persistence',
  llm_confidence: MATCH_EXTRACTION_CONFIDENCE,
  confidence: MATCH_EXTRACTION_CONFIDENCE,
  technique_name: 'Create or Modify System Process: Systemd Service',
  reference: 'https://attack.mitre.org/techniques/T1543/002/',
  tactic_ids: ['TA0003'],
  validated_esql: [
    '// Generated from hunt.hunt_behavior',
    '// hunt: Hunt: Systemd Service (T1543.002)',
    `// severity: ${MATCH_EXTRACTION_SEVERITY}  risk_score: 99`,
    '// mitre_attack: T1543.002',
    'FROM logs-endpoint.events.process-* | WHERE process.name == "systemctl"',
  ].join('\n'),
  title: 'Hunt: Systemd Service (T1543.002)',
  severity: MATCH_EXTRACTION_SEVERITY,
  risk_score: 99,
  execution: {
    executed: true,
    row_count: 100,
    hit: false,
    inconclusive_reason: 'unlinked_to_report',
    row_limit_reached: true,
  },
  unlinked_match: {
    hosts: [MATCH_HOST],
    users: [MATCH_USER],
    hits: [
      {
        id: 'match-evt-1',
        index: PROCESS_INDEX,
        timestamp: '2026-07-30T13:30:00.000Z',
        host: MATCH_HOST,
        user: MATCH_USER,
      },
    ],
  },
  ...over,
});

const confirmedBehavior = (): Behavior => ({
  technique_id: CONFIRMED_TECHNIQUE_ID,
  evidence_quote: 'AssumeRole into an admin boundary',
  llm_confidence: 0.8,
  confidence: 0.8,
  technique_name: 'Valid Accounts: Cloud Accounts',
  reference: 'https://attack.mitre.org/techniques/T1078/004/',
  tactic_ids: ['TA0001'],
  validated_esql: 'FROM logs-aws.cloudtrail-* | WHERE event.action == "AssumeRole"',
  title: 'Hunt: Cloud Accounts (T1078.004)',
  severity: 'high',
  risk_score: 73,
  execution: { executed: true, row_count: 2, hit: true },
  affected_hosts: ['linked-host-1'],
  hits: [
    {
      id: 'linked-evt-1',
      index: '.ds-logs-aws.cloudtrail-default-2026.07.30-000001',
      timestamp: '2026-07-30T14:00:00.000Z',
      host: 'linked-host-1',
    },
  ],
});

const tier1 = (over: Partial<Tier1> = {}): Tier1 => ({
  tier: 1,
  status: 'no_environment_hits',
  has_confirmed_hit: false,
  searched_iocs: 1,
  searched_techniques: 0,
  resolved_iocs: [{ type: 'ip', value: '198.18.0.10' }],
  resolved_techniques: [],
  time_range: TIME_RANGE,
  counts: { total_hits: 0, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
  hits: [],
  affected_assets: { hosts: [], users: [], services: [] },
  per_index: [],
  ...over,
});

const ALERTS_INDEX = '.internal.alerts-security.alerts-default-000001';

const tier1Hit = (techniqueId?: string): Tier1 =>
  tier1({
    status: 'environment_hits_found',
    has_confirmed_hit: true,
    counts: { total_hits: 3, returned_hits: 1, affected_hosts: 1, affected_users: 0 },
    hits: [
      {
        index: ALERTS_INDEX,
        id: 'ioc-alert-1',
        timestamp: '2026-07-30T13:10:00.000Z',
        host: 'ioc-host-1',
        matched: techniqueId
          ? { field: 'kibana.alert.rule.threat.technique.id', technique_id: techniqueId }
          : { field: 'destination.ip', ioc: { type: 'ip', value: '198.18.0.10' } },
      },
    ],
    affected_assets: { hosts: [{ name: 'ioc-host-1', hit_count: 3 }], users: [], services: [] },
    per_index: [{ index: ALERTS_INDEX, hit_count: 3, required: true }],
  });

const run = (
  tier1Result: Tier1,
  behaviors: Behavior[],
  over: Partial<HuntCoordinatorCoreResult> = {}
): HuntCoordinatorCoreResult => ({
  status: 'tier1_and_tier2',
  report_id: 'report-1',
  run_id: 'run-1',
  index_patterns: ['logs-*'],
  tier2_targets: ['logs-endpoint.events.process-*'],
  tier2_target_sources: ['actionable'],
  report_intent_targets: [],
  actionable_indices: ['logs-endpoint.events.process-*'],
  tier1: tier1Result,
  tier2: {
    tier: 2,
    status: 'behaviors_proposed',
    behaviors,
    indexed_behaviors: [],
    has_hit: behaviors.some(({ execution }) => execution?.hit === true),
    next_step: 'n/a',
    incomplete: behaviors
      .filter(({ execution }) => execution?.inconclusive_reason === 'unlinked_to_report')
      .map(({ technique_id: techniqueId }) => ({
        reason: 'unlinked_to_report' as const,
        technique_id: techniqueId,
        detail: `Needs review: the query for ${techniqueId} matched at least 100 rows.`,
      })),
  },
  message: 'm',
  next_step: 'n/a',
  has_confirmed_hit: tier1Result.has_confirmed_hit || behaviors.some((b) => b.execution?.hit),
  completeness: 'incomplete_final',
  completed_successfully: false,
  ...over,
});

export interface MatchRunShape {
  name: string;
  result: HuntCoordinatorCoreResult;
  /** Techniques that get a "Needs review" finding. */
  unconfirmedTechniqueIds: string[];
}

/** Every way a run can hold a match beside what it confirmed. */
export const MATCH_RUN_SHAPES: MatchRunShape[] = [
  {
    name: 'matches only',
    result: run(tier1(), [matchBehavior()]),
    unconfirmedTechniqueIds: [MATCH_TECHNIQUE_ID],
  },
  {
    name: 'a confirmed technique plus a match on another',
    result: run(tier1(), [confirmedBehavior(), matchBehavior()]),
    unconfirmedTechniqueIds: [MATCH_TECHNIQUE_ID],
  },
  {
    name: 'a confirmed IOC Hunt hit with no technique plus a match',
    result: run(tier1Hit(), [matchBehavior()]),
    unconfirmedTechniqueIds: [MATCH_TECHNIQUE_ID],
  },
  {
    name: 'a technique confirmed by an attributed IOC Hunt hit whose behavior has only unlinked rows',
    result: run(tier1Hit(MATCH_TECHNIQUE_ID), [matchBehavior()]),
    unconfirmedTechniqueIds: [],
  },
];

/** The same run as today's hunt records it: the match is there, its rows are not kept. */
export const withoutMatchRows = (result: HuntCoordinatorCoreResult): HuntCoordinatorCoreResult => ({
  ...result,
  ...(result.tier2
    ? {
        tier2: {
          ...result.tier2,
          behaviors: result.tier2.behaviors.map(
            ({ unlinked_match: _rows, ...behavior }) => behavior
          ),
        },
      }
    : {}),
});

export const matchRunResult = (name: string): HuntCoordinatorCoreResult => {
  const shape = MATCH_RUN_SHAPES.find((candidate) => candidate.name === name);
  if (!shape) {
    throw new Error(`No run shape named ${name}`);
  }
  return shape.result;
};

const asAttachment = ({ attachment_id: id, data }: SseEntry): VersionedAttachment => ({
  id,
  type: 'security.significant_security_event',
  current_version: 1,
  versions: [{ version: 1, created_at: '2026-07-30T15:00:00.000Z', content_hash: id, data }],
});

/** What the run attached: its confirmed findings, and a "Needs review" finding per match. */
export const findingAttachments = (result: HuntCoordinatorCoreResult, reportId: string) => ({
  confirmed: result.has_confirmed_hit
    ? buildSseData(result, reportId, { spaceId: 'default' }).map(asAttachment)
    : [],
  unconfirmed: buildUnconfirmedSseData(result, reportId, { spaceId: 'default' }).map(asAttachment),
});
