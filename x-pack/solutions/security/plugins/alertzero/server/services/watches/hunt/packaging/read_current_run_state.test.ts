/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VersionedAttachment } from '@kbn/agent-builder-common';
import type { HuntCoordinatorCoreResult } from '../hunt_coordinator';
import {
  MATCH_HOST,
  MATCH_RUN_SHAPES,
  MATCH_TECHNIQUE_ID,
} from '../common/match_run_shapes.fixture';
import { buildSseData, buildUnconfirmedSseData, type SseEntry } from '../common/sse_mapper';
import { readCurrentRunState, readUnconfirmedFindingHosts } from './read_current_run_state';
import type { RehydrateProcessSelectors } from './rehydrate_process_selectors';

const reportId = 'rpt-package-1';
const runId = 'run-abc';

const sseAttachment = ({
  actionableIndices,
  events,
  attachmentId = 'sse-1',
  title = 'Test SSE',
  evidenceFor = ['Tier 1 hit'],
  tier1TotalHits = 1,
  tier1Indices = ['.ds-logs-endpoint.events.process-default-2026.09.25-000001'],
  tier2Behaviors = [],
  techniqueIds = ['T1078.004'],
  techniqueLabels = [],
  hypothesis = 'test',
  userNames = [],
  tier2Targets,
  severity = 'high',
  corroboratedTechniqueId,
  entities = [
    { field: 'host.name', value: 'host-a' },
    ...userNames.map((value) => ({ field: 'user.name', value })),
  ],
  confidence = 0.9,
  timeRange = { from: '2026-09-25T00:00:00.000Z', to: '2026-09-25T01:00:00.000Z' },
  manualRemediation,
}: {
  actionableIndices?: string[];
  events?: Array<{
    event_id: string;
    source_index: string;
    matched?: { technique_id?: string; field: string; ioc?: { type: 'ip'; value: string } };
  }>;
  attachmentId?: string;
  title?: string;
  evidenceFor?: string[];
  tier1TotalHits?: number;
  /** Tier 1 `per_index` hit indices, each carrying `tier1TotalHits` hits. */
  tier1Indices?: string[];
  entities?: Array<{ field: string; value: string; local?: boolean; remote_clusters?: string[] }>;
  severity?: 'low' | 'medium' | 'high' | 'critical';
  tier2Behaviors?: Array<{
    technique_id: string;
    technique_name?: string;
    row_count: number;
    hit?: boolean;
    validated_esql?: string;
  }>;
  /** Technique SKIs this entry lists, proposed or corroborated. */
  techniqueIds?: string[];
  /** Technique SKI values in `T1078.004 (Cloud Accounts)` form, the technique-name source. */
  techniqueLabels?: string[];
  hypothesis?: string;
  userNames?: string[];
  tier2Targets?: string[];
  /**
   * Mirrors `sse_mapper`'s `corroborated_technique_id`: set only on an entry scoped to a
   * technique the run actually corroborated, never on the report-scoped fallback entry.
   */
  corroboratedTechniqueId?: string;
  confidence?: number;
  timeRange?: { from: string; to: string };
  manualRemediation?: string[];
}): VersionedAttachment => ({
  id: attachmentId,
  type: 'security.significant_security_event',
  current_version: 1,
  versions: [
    {
      version: 1,
      created_at: '2026-09-25T00:00:00.000Z',
      content_hash: 'abc',
      data: {
        title,
        severity,
        confidence,
        status: 'open',
        source_watch: 'system-security-hunt-continuous-threat-hunt',
        capability: 'continuous_threat_hunt',
        run_id: runId,
        report_id: reportId,
        ...(corroboratedTechniqueId ? { corroborated_technique_id: corroboratedTechniqueId } : {}),
        security_knowledge_indicators: [
          ...techniqueIds.map((techniqueId) => ({
            type: 'technique' as const,
            value: techniqueId,
            technique_id: techniqueId,
          })),
          ...techniqueLabels.map((label) => ({
            type: 'technique' as const,
            value: label,
            technique_id: label.split(' ')[0],
          })),
        ],
        entities,
        events: events ?? [
          {
            event_id: 'evt-1',
            source_index: '.ds-logs-endpoint.events.process-default-2026.09.25-000001',
          },
        ],
        ...(manualRemediation
          ? { maps_to_proposal: { manual_remediation: manualRemediation } }
          : {}),
        hypothesis_tested: hypothesis,
        evidence_for: evidenceFor,
        evidence_against: [],
        evaluation_record_ref: 'eval-1',
        hunt_result: {
          has_confirmed_hit: true,
          hit_sources: ['tier1'],
          time_range: timeRange,
          tier1: {
            status: 'environment_hits_found',
            counts: {
              total_hits: tier1TotalHits * Math.max(tier1Indices.length, 1),
              returned_hits: tier1TotalHits * Math.max(tier1Indices.length, 1),
              affected_hosts: 1,
              affected_users: 0,
            },
            per_index: tier1Indices.map((index) => ({
              index,
              hit_count: tier1TotalHits,
              required: true,
            })),
            resolved_iocs: [],
          },
          ...(tier2Behaviors.length > 0
            ? {
                tier2: {
                  status: 'behaviors_proposed',
                  behaviors: tier2Behaviors.map((behavior) => ({
                    technique_id: behavior.technique_id,
                    technique_name: behavior.technique_name,
                    tactic_ids: [],
                    confidence: 0.8,
                    title: `Hunted ${behavior.technique_id}`,
                    ...(behavior.validated_esql ? { validated_esql: behavior.validated_esql } : {}),
                    execution: {
                      executed: true,
                      row_count: behavior.row_count,
                      hit: behavior.hit ?? true,
                    },
                  })),
                },
              }
            : {}),
          ...(tier2Targets ? { tier2_targets: tier2Targets } : {}),
          ...(actionableIndices !== undefined
            ? { actionable_indices: actionableIndices }
            : { actionable_indices: ['logs-endpoint.events.process-*'] }),
        },
      },
    },
  ],
});

describe('readCurrentRunState', () => {
  const resolveHostEnrollment = async () => ({
    enrolled: true as const,
    agentId: 'agent-1',
    capabilities: ['isolation'],
    capabilitiesSource: 'reported' as const,
  });
  const rehydrateProcessSelectors = async () => [];

  it('matches a .ds- backing event index against a *-suffixed actionable pattern', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({
          actionableIndices: ['logs-endpoint.events.process-*'],
          events: [
            {
              event_id: 'evt-1',
              source_index: '.ds-logs-endpoint.events.process-default-2026.09.25-000001',
            },
          ],
        }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.allEventsActionable).toBe(true);
    expect(state?.hasProcessBearingEvent).toBe(true);
  });

  it('treats an empty actionable list as not host-scoped when events exist', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({
          actionableIndices: [],
          events: [
            {
              event_id: 'evt-1',
              source_index: '.ds-logs-endpoint.events.process-default-2026.09.25-000001',
            },
          ],
        }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.allEventsActionable).toBe(false);
    expect(state?.hasProcessBearingEvent).toBe(false);
  });

  it('never reads remote evidence as host-scoped, even when a remote pattern is actionable', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({
          actionableIndices: [
            'logs-endpoint.events.process-*',
            'infosec_zocalo:logs-endpoint.events.process-*',
          ],
          events: [
            {
              event_id: 'evt-remote',
              source_index:
                'infosec_zocalo:.ds-logs-endpoint.events.process-default-2026.09.25-000001',
            },
          ],
        }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.allEventsActionable).toBe(false);
    expect(state?.hasProcessBearingEvent).toBe(false);
  });

  describe('resolving host enrollment when the evidence is remote', () => {
    const remoteIndex = 'infosec_zocalo:.ds-logs-endpoint.events.process-default-2026.09.25-000001';
    const localIndex = '.ds-logs-endpoint.events.process-default-2026.09.25-000001';

    it('resolves no host when every hit is on a remote cluster', async () => {
      const resolve = jest.fn(resolveHostEnrollment);
      const state = await readCurrentRunState({
        attachments: [
          sseAttachment({
            tier1Indices: [remoteIndex],
            events: [{ event_id: 'evt-remote', source_index: remoteIndex }],
          }),
        ],
        reportId,
        runId,
        resolveHostEnrollment: resolve,
        rehydrateProcessSelectors,
      });

      expect(resolve).not.toHaveBeenCalled();
      expect(state?.hosts).toEqual([{ name: 'host-a', enrolled: false, capabilities: [] }]);
    });

    it('resolves no host when the only hits are remote alerts, which carry no ref', async () => {
      const resolve = jest.fn(resolveHostEnrollment);
      await readCurrentRunState({
        attachments: [
          sseAttachment({
            tier1Indices: ['infosec_zocalo:.internal.alerts-security.alerts-default-000001'],
            events: [],
          }),
        ],
        reportId,
        runId,
        resolveHostEnrollment: resolve,
        rehydrateProcessSelectors,
      });

      expect(resolve).not.toHaveBeenCalled();
    });

    it('resolves no host when the run has no hit index at all', async () => {
      const resolve = jest.fn(resolveHostEnrollment);
      const state = await readCurrentRunState({
        attachments: [sseAttachment({ tier1Indices: [], events: [] })],
        reportId,
        runId,
        resolveHostEnrollment: resolve,
        rehydrateProcessSelectors,
      });

      expect(resolve).not.toHaveBeenCalled();
      expect(state?.hosts).toEqual([{ name: 'host-a', enrolled: false, capabilities: [] }]);
    });

    it.each([
      ['a local Tier 1 hit index', [remoteIndex, localIndex], [remoteIndex]],
      ['a local event ref', [remoteIndex], [remoteIndex, localIndex]],
    ])('still resolves hosts when the run has %s', async (_label, tier1Indices, sources) => {
      const resolve = jest.fn(resolveHostEnrollment);
      const state = await readCurrentRunState({
        attachments: [
          sseAttachment({
            tier1Indices,
            events: sources.map((source, i) => ({ event_id: `evt-${i}`, source_index: source })),
          }),
        ],
        reportId,
        runId,
        resolveHostEnrollment: resolve,
        rehydrateProcessSelectors,
      });

      expect(resolve).toHaveBeenCalledWith('host-a');
      expect(state?.hosts[0]?.enrolled).toBe(true);
    });

    it('resolves no host in an all-remote run even when its entity claims a local origin', async () => {
      // `local` is writable by whoever writes the SSE, so it may narrow the run-wide cut but
      // must never widen it.
      const resolve = jest.fn(resolveHostEnrollment);
      const state = await readCurrentRunState({
        attachments: [
          sseAttachment({
            tier1Indices: [remoteIndex],
            events: [{ event_id: 'evt-remote', source_index: remoteIndex }],
            entities: [{ field: 'host.name', value: 'ubuntu', local: true, remote_clusters: [] }],
          }),
        ],
        reportId,
        runId,
        resolveHostEnrollment: resolve,
        rehydrateProcessSelectors,
      });

      expect(resolve).not.toHaveBeenCalled();
      expect(state?.hosts).toEqual([{ name: 'ubuntu', enrolled: false, capabilities: [] }]);
    });

    describe('in a mixed local/remote run', () => {
      const readMixedRun = async (
        entities: Array<{
          field: string;
          value: string;
          local?: boolean;
          remote_clusters?: string[];
        }>
      ) => {
        const resolve = jest.fn(resolveHostEnrollment);
        const state = await readCurrentRunState({
          attachments: [sseAttachment({ tier1Indices: [remoteIndex, localIndex], entities })],
          reportId,
          runId,
          resolveHostEnrollment: resolve,
          rehydrateProcessSelectors,
        });
        return { resolve, hosts: state?.hosts ?? [] };
      };

      it('resolves the local host and skips the remote-only one, naming its cluster', async () => {
        const { resolve, hosts } = await readMixedRun([
          { field: 'host.name', value: 'web-1', local: true, remote_clusters: [] },
          {
            field: 'host.name',
            value: 'ubuntu',
            local: false,
            remote_clusters: ['infosec_zocalo'],
          },
        ]);

        expect(resolve).toHaveBeenCalledTimes(1);
        expect(resolve).toHaveBeenCalledWith('web-1');
        expect(hosts).toEqual([
          expect.objectContaining({ name: 'web-1', enrolled: true, agentId: 'agent-1' }),
          { name: 'ubuntu', enrolled: false, capabilities: [], remoteClusters: ['infosec_zocalo'] },
        ]);
      });

      it('resolves a host seen on both the local and a remote cluster', async () => {
        const { resolve } = await readMixedRun([
          { field: 'host.name', value: 'web-1', local: true, remote_clusters: ['infosec_zocalo'] },
        ]);

        expect(resolve).toHaveBeenCalledWith('web-1');
      });

      it('resolves a host whose origin is unknown on the run-wide local evidence', async () => {
        // An SSE written before entities carried an origin keeps today's behavior.
        const { resolve } = await readMixedRun([{ field: 'host.name', value: 'web-1' }]);

        expect(resolve).toHaveBeenCalledWith('web-1');
      });

      it('merges a host origin across current-run SSEs', async () => {
        const resolve = jest.fn(resolveHostEnrollment);
        await readCurrentRunState({
          attachments: [
            sseAttachment({
              attachmentId: 'sse-1',
              tier1Indices: [remoteIndex, localIndex],
              entities: [
                { field: 'host.name', value: 'ubuntu', local: false, remote_clusters: ['b'] },
              ],
            }),
            sseAttachment({
              attachmentId: 'sse-2',
              tier1Indices: [localIndex],
              entities: [{ field: 'host.name', value: 'ubuntu', local: true, remote_clusters: [] }],
            }),
          ],
          reportId,
          runId,
          resolveHostEnrollment: resolve,
          rehydrateProcessSelectors,
        });

        expect(resolve).toHaveBeenCalledWith('ubuntu');
      });

      it('lists every cluster of a host seen remote-only on several SSEs', async () => {
        const resolve = jest.fn(resolveHostEnrollment);
        const state = await readCurrentRunState({
          attachments: [
            sseAttachment({
              attachmentId: 'sse-1',
              tier1Indices: [remoteIndex, localIndex],
              entities: [
                { field: 'host.name', value: 'ubuntu', local: false, remote_clusters: ['c'] },
              ],
            }),
            sseAttachment({
              attachmentId: 'sse-2',
              entities: [
                { field: 'host.name', value: 'ubuntu', local: false, remote_clusters: ['b'] },
              ],
            }),
          ],
          reportId,
          runId,
          resolveHostEnrollment: resolve,
          rehydrateProcessSelectors,
        });

        expect(resolve).not.toHaveBeenCalled();
        expect(state?.hosts).toEqual([
          { name: 'ubuntu', enrolled: false, capabilities: [], remoteClusters: ['b', 'c'] },
        ]);
      });

      it('reads a remote origin naming no cluster as unknown, following the run-wide rule', async () => {
        const { resolve, hosts } = await readMixedRun([
          { field: 'host.name', value: 'web-1', local: false, remote_clusters: [] },
        ]);

        expect(resolve).toHaveBeenCalledWith('web-1');
        expect(hosts[0]).not.toHaveProperty('remoteClusters');
      });

      it('keeps a remote-only host unresolved when a host.hostname entity names it too', async () => {
        const { resolve, hosts } = await readMixedRun([
          { field: 'host.name', value: 'ubuntu', local: false, remote_clusters: ['r'] },
          { field: 'host.hostname', value: 'ubuntu' },
        ]);

        expect(resolve).not.toHaveBeenCalled();
        expect(hosts).toEqual([
          { name: 'ubuntu', enrolled: false, capabilities: [], remoteClusters: ['r'] },
        ]);
      });
    });
  });

  it('unions actionable_indices across current-run SSEs', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({
          attachmentId: 'sse-aws',
          actionableIndices: ['logs-aws.cloudtrail-*'],
          events: [
            {
              event_id: 'evt-aws',
              source_index: '.ds-logs-aws.cloudtrail-default-2026.09.25-000001',
            },
          ],
        }),
        sseAttachment({
          attachmentId: 'sse-endpoint',
          actionableIndices: ['logs-endpoint.events.process-*'],
          events: [
            {
              event_id: 'evt-endpoint',
              source_index: '.ds-logs-endpoint.events.process-default-2026.09.25-000001',
            },
          ],
        }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.allEventsActionable).toBe(true);
    expect(state?.hasProcessBearingEvent).toBe(true);
  });

  it('is host-scoped when there are no event refs', async () => {
    const state = await readCurrentRunState({
      attachments: [sseAttachment({ actionableIndices: [], events: [] })],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.allEventsActionable).toBe(true);
    expect(state?.hasProcessBearingEvent).toBe(false);
  });

  it('counts current-run SSE attachments actually matched, for the packaging shortfall check', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({ attachmentId: 'sse-1' }),
        sseAttachment({ attachmentId: 'sse-2' }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.sseCount).toBe(2);
  });

  it('returns undefined when no current-run SSE exists', async () => {
    const state = await readCurrentRunState({
      attachments: [],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state).toBeUndefined();
  });

  // A confidence above 1 fails the read schema, while the run and report ids still match.
  it('skips a current-run finding that does not parse, and counts only the ones that do', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({ attachmentId: 'sse-1', title: 'Parsed finding' }),
        sseAttachment({ attachmentId: 'sse-2', title: 'Unparseable finding', confidence: 2 }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect({ sseCount: state?.sseCount, titles: state?.titles }).toEqual({
      sseCount: 1,
      titles: ['Parsed finding'],
    });
  });

  it('returns undefined when the only current-run finding does not parse', async () => {
    const state = await readCurrentRunState({
      attachments: [sseAttachment({ confidence: 2 })],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state).toBeUndefined();
  });

  it('extracts and dedupes user.name and service.name entities across current-run SSEs', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({
          attachmentId: 'sse-1',
          entities: [
            { field: 'host.name', value: 'host-a' },
            { field: 'user.name', value: 'dev-user' },
            { field: 'service.name', value: 'escalated-role' },
          ],
        }),
        sseAttachment({
          attachmentId: 'sse-2',
          entities: [
            { field: 'user.name', value: 'dev-user' },
            { field: 'user.name', value: 'ops-user' },
            { field: 'service.name', value: 'escalated-role' },
          ],
        }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.users).toEqual(['dev-user', 'ops-user']);
    expect(state?.services).toEqual(['escalated-role']);
    expect(state?.hosts.map((h) => h.name)).toEqual(['host-a']);
  });

  it('ignores other allowlisted entity fields when extracting identities, but flags them as unnamed identity evidence', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({
          entities: [
            { field: 'host.name', value: 'host-a' },
            { field: 'user.email', value: 'dev@example.com' },
            { field: 'host.id', value: 'h-1' },
          ],
        }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.users).toEqual([]);
    expect(state?.services).toEqual([]);
    // user.email can't be named as a subject, but it's still identity evidence -- unlike
    // host.id, which isn't identity evidence at all and must not flip this flag on its own.
    expect(state?.hasUnnamedIdentityEntity).toBe(true);
  });

  it('does not treat host.id as unnamed identity evidence', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({
          entities: [
            { field: 'host.name', value: 'host-a' },
            { field: 'host.id', value: 'h-1' },
          ],
        }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.hasUnnamedIdentityEntity).toBe(false);
  });

  it.each(['user.id', 'service.id'] as const)(
    'flags %s as unnamed identity evidence',
    async (field) => {
      const state = await readCurrentRunState({
        attachments: [
          sseAttachment({
            entities: [{ field, value: 'some-id' }],
          }),
        ],
        reportId,
        runId,
        resolveHostEnrollment,
        rehydrateProcessSelectors,
      });

      expect(state?.hasUnnamedIdentityEntity).toBe(true);
    }
  );

  it('does not flag unnamed identity evidence when every entity is already named or host-scoped', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({
          entities: [
            { field: 'host.name', value: 'host-a' },
            { field: 'user.name', value: 'dev-user' },
            { field: 'service.name', value: 'escalated-role' },
          ],
        }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.hasUnnamedIdentityEntity).toBe(false);
  });

  it('takes the max severity across current-run SSEs', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({ attachmentId: 'sse-1', severity: 'medium' }),
        sseAttachment({ attachmentId: 'sse-2', severity: 'critical' }),
        sseAttachment({ attachmentId: 'sse-3', severity: 'low' }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.severity).toBe('critical');
  });

  it('dedupes identical titles and evidence lines across current-run SSEs', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({ attachmentId: 'sse-1', title: 'Same finding', evidenceFor: ['Same line'] }),
        sseAttachment({ attachmentId: 'sse-2', title: 'Same finding', evidenceFor: ['Same line'] }),
        sseAttachment({ attachmentId: 'sse-3', title: 'Same finding', evidenceFor: ['Same line'] }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.titles).toEqual(['Same finding']);
    expect(state?.evidenceLines).toEqual(['Same line']);
  });

  it('still extracts manual remediation from maps_to_proposal when the SSE has no timeline', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({
          attachmentId: 'sse-1',
          manualRemediation: ['Rotate the key', 'Reset MFA'],
        }),
        sseAttachment({ attachmentId: 'sse-2', manualRemediation: ['Reset MFA'] }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.manualRemediation).toEqual(['Rotate the key', 'Reset MFA']);
  });

  it('takes the max Tier 1 total hits across current-run SSEs', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({ attachmentId: 'sse-1', tier1TotalHits: 2 }),
        sseAttachment({ attachmentId: 'sse-2', tier1TotalHits: 4 }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.evidence.tier1HitCount).toBe(4);
  });

  it('unions confirmed Tier 2 behaviors by technique_id, ignoring non-hit behaviors', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({
          attachmentId: 'sse-1',
          tier2Behaviors: [
            { technique_id: 'T1059.001', row_count: 3, hit: true },
            { technique_id: 'T1078.004', row_count: 1, hit: false },
          ],
        }),
        sseAttachment({
          attachmentId: 'sse-2',
          tier2Behaviors: [{ technique_id: 'T1078.004', row_count: 4, hit: true }],
        }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.evidence.tier2Confirmed).toEqual([
      { techniqueId: 'T1059.001', techniqueName: undefined, rowCount: 3 },
      { techniqueId: 'T1078.004', techniqueName: undefined, rowCount: 4 },
    ]);
  });

  it('collects every technique seen but only the ones an entry corroborated', async () => {
    // The report-scoped fallback entry: lists both proposed techniques, corroborates neither.
    const state = await readCurrentRunState({
      attachments: [sseAttachment({ techniqueIds: ['T1078.004', 'T1021.001'] })],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.techniques.sort()).toEqual(['T1021.001', 'T1078.004']);
    expect(state?.corroboratedTechniques).toEqual([]);
  });

  it('marks a technique corroborated only when its own entry says so', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({
          techniqueIds: ['T1078.004'],
          corroboratedTechniqueId: 'T1078.004',
        }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.techniques).toEqual(['T1078.004']);
    expect(state?.corroboratedTechniques).toEqual(['T1078.004']);
  });

  it('does not let one corroborated entry vouch for another entry’s uncorroborated technique', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({
          attachmentId: 'sse-1',
          techniqueIds: ['T1078.004'],
          corroboratedTechniqueId: 'T1078.004',
        }),
        sseAttachment({ attachmentId: 'sse-2', techniqueIds: ['T1021.001'] }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.techniques.sort()).toEqual(['T1021.001', 'T1078.004']);
    expect(state?.corroboratedTechniques).toEqual(['T1078.004']);
  });

  describe('findings', () => {
    const readFindings = async (attachments: ReturnType<typeof sseAttachment>[]) =>
      readCurrentRunState({
        attachments,
        reportId,
        runId,
        resolveHostEnrollment,
        rehydrateProcessSelectors,
      });

    it('returns one finding per current-run SSE', async () => {
      const state = await readFindings([
        sseAttachment({ attachmentId: 'sse-1' }),
        sseAttachment({ attachmentId: 'sse-2' }),
      ]);

      expect(state?.findings).toHaveLength(2);
    });

    it('returns source event refs with the technique each was matched to', async () => {
      const state = await readFindings([
        sseAttachment({
          events: [
            {
              event_id: 'evt-1',
              source_index: '.ds-logs-aws.cloudtrail-default-2026.10.08-000001',
              matched: { technique_id: 'T1078.004', field: '_id' },
            },
          ],
        }),
      ]);

      expect(state?.findings[0].eventRefs).toEqual([
        {
          index: '.ds-logs-aws.cloudtrail-default-2026.10.08-000001',
          techniqueId: 'T1078.004',
        },
      ]);
    });

    it('returns the Tier 1 hit indices', async () => {
      const state = await readFindings([sseAttachment({})]);

      expect(state?.findings[0].tier1Indices).toEqual([
        '.ds-logs-endpoint.events.process-default-2026.09.25-000001',
      ]);
    });

    it('returns the hypothesis the finding was tested on', async () => {
      const state = await readFindings([sseAttachment({ hypothesis: 'AssumeRole into role X.' })]);

      expect(state?.findings[0].hypothesis).toBe('AssumeRole into role X.');
    });

    it('treats the generic evaluated-report hypothesis as absent', async () => {
      const state = await readFindings([
        sseAttachment({ hypothesis: 'Hunt Watch evaluated report rpt-1 against the environment.' }),
      ]);

      expect(state?.findings[0].hypothesis).toBeUndefined();
    });

    it('returns an executed behavior with its query and row count', async () => {
      const state = await readFindings([
        sseAttachment({
          tier2Behaviors: [
            {
              technique_id: 'T1078.004',
              row_count: 2,
              validated_esql: 'FROM logs-aws.cloudtrail-* | LIMIT 25',
            },
          ],
        }),
      ]);

      expect(state?.findings[0].behaviors).toEqual([
        expect.objectContaining({
          techniqueId: 'T1078.004',
          validatedEsql: 'FROM logs-aws.cloudtrail-* | LIMIT 25',
          rowCount: 2,
          hit: true,
        }),
      ]);
    });

    it('leaves out a behavior with no query', async () => {
      const state = await readFindings([
        sseAttachment({ tier2Behaviors: [{ technique_id: 'T1078.004', row_count: 2 }] }),
      ]);

      expect(state?.findings[0].behaviors).toEqual([]);
    });

    it('returns the hunt window', async () => {
      const state = await readFindings([sseAttachment({})]);

      expect(state?.window).toEqual({
        from: '2026-09-25T00:00:00.000Z',
        to: '2026-09-25T01:00:00.000Z',
      });
    });
  });

  it('reads technique names from technique SKI labels', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({
          techniqueIds: [],
          techniqueLabels: ['T1078.004 (Cloud Accounts)'],
        }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.techniqueNames).toEqual({ 'T1078.004': 'Cloud Accounts' });
  });

  it('collects distinct user names across attachments', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({ attachmentId: 'sse-1', userNames: ['escalated-role', 'dev-user'] }),
        sseAttachment({ attachmentId: 'sse-2', userNames: ['dev-user'] }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.users).toEqual(['escalated-role', 'dev-user']);
  });

  it.each([
    ['critical', 'high', 'critical'],
    ['high', 'critical', 'critical'],
    ['low', 'medium', 'medium'],
  ] as const)(
    'picks the highest severity across attachments (%s vs %s -> %s)',
    async (severityA, severityB, expected) => {
      const state = await readCurrentRunState({
        attachments: [
          sseAttachment({ attachmentId: 'sse-1', severity: severityA }),
          sseAttachment({ attachmentId: 'sse-2', severity: severityB }),
        ],
        reportId,
        runId,
        resolveHostEnrollment,
        rehydrateProcessSelectors,
      });

      expect(state?.severity).toBe(expected);
    }
  );

  it('takes the max severity and max confidence across current-run SSEs', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({ attachmentId: 'sse-1', severity: 'medium', confidence: 0.95 }),
        sseAttachment({ attachmentId: 'sse-2', severity: 'critical', confidence: 0.6 }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.severity).toBe('critical');
    expect(state?.confidence).toBe(0.95);
  });

  it('takes the min from / max to of hunt_result.time_range as the hunt window', async () => {
    const state = await readCurrentRunState({
      attachments: [
        sseAttachment({
          attachmentId: 'sse-1',
          timeRange: { from: '2026-09-20T00:00:00.000Z', to: '2026-09-22T00:00:00.000Z' },
        }),
        sseAttachment({
          attachmentId: 'sse-2',
          timeRange: { from: '2026-09-21T00:00:00.000Z', to: '2026-09-25T00:00:00.000Z' },
        }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });

    expect(state?.huntWindow).toEqual({
      from: '2026-09-20T00:00:00.000Z',
      to: '2026-09-25T00:00:00.000Z',
    });
  });

  it('threads endpoint capabilities and their source from the enrollment resolver onto the host, none when unenrolled', async () => {
    const state = await readCurrentRunState({
      attachments: [sseAttachment({})],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors,
    });
    expect(state?.hosts).toEqual([
      {
        name: 'host-a',
        enrolled: true,
        agentId: 'agent-1',
        capabilities: ['isolation'],
        capabilitiesSource: 'reported',
      },
    ]);

    const unavailable = await readCurrentRunState({
      attachments: [sseAttachment({})],
      reportId,
      runId,
      resolveHostEnrollment: async () => ({
        enrolled: true as const,
        agentId: 'agent-1',
        capabilities: [],
        capabilitiesSource: 'unavailable' as const,
      }),
      rehydrateProcessSelectors,
    });
    expect(unavailable?.hosts).toEqual([
      {
        name: 'host-a',
        enrolled: true,
        agentId: 'agent-1',
        capabilities: [],
        capabilitiesSource: 'unavailable',
      },
    ]);

    const unenrolled = await readCurrentRunState({
      attachments: [sseAttachment({})],
      reportId,
      runId,
      resolveHostEnrollment: async () => ({ enrolled: false }),
      rehydrateProcessSelectors,
    });
    expect(unenrolled?.hosts).toEqual([{ name: 'host-a', enrolled: false, capabilities: [] }]);
  });

  it('forwards matched.ioc to the rehydrator as a presence flag alongside technique_id', async () => {
    const rehydrate: jest.MockedFunction<RehydrateProcessSelectors> = jest
      .fn()
      .mockResolvedValue([]);
    await readCurrentRunState({
      attachments: [
        sseAttachment({
          events: [
            {
              event_id: 'evt-ioc',
              source_index: '.ds-logs-endpoint.events.process-default-2026.09.25-000001',
              matched: { field: 'destination.ip', ioc: { type: 'ip', value: '203.0.113.9' } },
            },
            {
              event_id: 'evt-technique',
              source_index: '.ds-logs-endpoint.events.process-default-2026.09.25-000001',
              matched: { field: '_id', technique_id: 'T1059.001' },
            },
            {
              event_id: 'evt-plain',
              source_index: '.ds-logs-endpoint.events.process-default-2026.09.25-000001',
            },
          ],
        }),
      ],
      reportId,
      runId,
      resolveHostEnrollment,
      rehydrateProcessSelectors: rehydrate,
    });

    expect(rehydrate).toHaveBeenCalledWith({
      alerts: [],
      events: [
        {
          event_id: 'evt-ioc',
          source_index: '.ds-logs-endpoint.events.process-default-2026.09.25-000001',
          matched: { ioc: true },
        },
        {
          event_id: 'evt-technique',
          source_index: '.ds-logs-endpoint.events.process-default-2026.09.25-000001',
          matched: { technique_id: 'T1059.001' },
        },
        {
          event_id: 'evt-plain',
          source_index: '.ds-logs-endpoint.events.process-default-2026.09.25-000001',
        },
      ],
    });
  });
  describe('"Needs review" findings', () => {
    const runShape = (name: string): HuntCoordinatorCoreResult => {
      const found = MATCH_RUN_SHAPES.find((candidate) => candidate.name === name);
      if (!found) {
        throw new Error(`No run shape named ${name}`);
      }
      return found.result;
    };
    const result = runShape('a confirmed technique plus a match on another');
    const asAttachment = ({ attachment_id: id, data }: SseEntry): VersionedAttachment => ({
      id,
      type: 'security.significant_security_event',
      current_version: 1,
      versions: [{ version: 1, created_at: '2026-07-30T15:00:00.000Z', content_hash: id, data }],
    });
    const confirmed = buildSseData(result, reportId, { spaceId: 'default' }).map(asAttachment);
    const unconfirmed = buildUnconfirmedSseData(result, reportId, { spaceId: 'default' }).map(
      asAttachment
    );
    const read = (attachments: VersionedAttachment[], run = result.run_id) =>
      readCurrentRunState({
        attachments,
        reportId,
        runId: run,
        resolveHostEnrollment,
        rehydrateProcessSelectors,
      });

    it('reads the run state from the confirmed findings alone, and counts only those', async () => {
      const withMatch = await read([...confirmed, ...unconfirmed]);

      expect(unconfirmed).toHaveLength(1);
      expect(withMatch).toEqual(await read(confirmed));
      expect(withMatch?.sseCount).toBe(confirmed.length);
      expect(withMatch?.hosts.map(({ name }) => name)).not.toContain(MATCH_HOST);
    });

    it('reads no run state when the only current-run findings need review', async () => {
      expect(await read(unconfirmed)).toBeUndefined();
    });

    it('names the hosts of each current-run finding that needs review, by technique', () => {
      expect(
        readUnconfirmedFindingHosts({
          attachments: [...confirmed, ...unconfirmed],
          reportId,
          runId: result.run_id,
        })
      ).toEqual({ [MATCH_TECHNIQUE_ID]: [MATCH_HOST] });
    });

    it('names none from another run or another report', () => {
      expect(
        readUnconfirmedFindingHosts({ attachments: unconfirmed, reportId, runId: 'run-other' })
      ).toEqual({});
      expect(
        readUnconfirmedFindingHosts({
          attachments: unconfirmed,
          reportId: 'rpt-other',
          runId: result.run_id,
        })
      ).toEqual({});
    });
  });
});
