/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { get } from 'lodash';
import { useMemo } from 'react';
import { lastValueFrom } from 'rxjs';
import type { estypes } from '@elastic/elasticsearch';
import { useQuery } from '@kbn/react-query';
import type { IKibanaSearchRequest, IKibanaSearchResponse } from '@kbn/search-types';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { useKibana } from '../../../../common/lib/kibana';
import { CriticalityLevels } from '../../../../../common/entity_analytics/asset_criticality/constants';
import type { CriticalityLevel } from '../../../../../common/entity_analytics/asset_criticality/types';
import { RiskSeverity } from '../../../../../common/search_strategy';
import { getRiskScoreTimeSeriesIndex } from '../../../../../common/entity_analytics/risk_engine/indices';
import { getEntityAlias } from '../../home/entities_grid/queries/esql';
import type { SessionRecord } from '../sessions/session_records';
import type { AgentGroupRow } from '../types';
import { firstString, toNumber } from '../utils';
import type { SearchService } from './esql';

interface HostContext {
  entityId?: string;
  os?: string;
  cloudProvider?: string;
  instanceId?: string;
  criticality?: CriticalityLevel;
  riskLevel?: RiskSeverity;
  riskScore?: number;
  riskTimestamp?: string;
}

type Source = Record<string, unknown>;
const textField = (doc: Source, field: string) => firstString(get(doc, field));
const riskSeverity = (value?: string): RiskSeverity | undefined =>
  Object.values(RiskSeverity).find((level) => level === value);
const EMPTY_HOSTS: ReadonlyMap<string, HostContext> = new Map();

const readSources = async (
  search: SearchService,
  params: estypes.SearchRequest,
  signal?: AbortSignal
) => {
  const response = await lastValueFrom(
    search.search<
      IKibanaSearchRequest<estypes.SearchRequest>,
      IKibanaSearchResponse<estypes.SearchResponse<Source>>
    >(
      { params: { ...params, ignore_unavailable: true, allow_no_indices: true } },
      { abortSignal: signal }
    )
  );
  const raw = response.rawResponse;
  return {
    records: raw.hits.hits.flatMap((hit): Source[] => (hit._source ? [hit._source] : [])),
    partial: !!raw.timed_out || raw._shards.failed > 0,
  };
};

export const useAssetEntityContext = (
  row: AgentGroupRow,
  sessions: readonly SessionRecord[],
  storeInstalled: boolean
): {
  profile?: { provider?: string; jobTitle?: string; department?: string };
  hosts: ReadonlyMap<string, HostContext>;
  partial: boolean;
} => {
  const space = useSpaceId();
  const { data } = useKibana().services;
  const hostIds = useMemo(
    () =>
      [
        ...new Set(sessions.flatMap((s) => (s.hostId && s.processEntityId ? [s.hostId] : []))),
      ].sort(),
    [sessions]
  );
  const provider = row.person?.provider;
  const userId = row.person?.providerUserId;
  const profileQuery = useQuery({
    queryKey: ['aiSecurityAssetProfile', space, provider, userId],
    enabled: storeInstalled && !!space && provider === 'okta' && !!userId,
    queryFn: async ({ signal }) => {
      if (!space || !userId) return { partial: false };
      const { records, partial } = await readSources(
        data.search,
        {
          index: `logs-entityanalytics_okta.user-${space}`,
          size: 1,
          query: { term: { 'user.id': userId } },
          sort: [{ '@timestamp': 'desc' }],
          _source: ['user.profile.job_title', 'user.profile.department'],
        },
        signal
      );
      const profile = records[0];
      return {
        profile: profile && {
          provider: 'Okta',
          jobTitle: textField(profile, 'user.profile.job_title'),
          department: textField(profile, 'user.profile.department'),
        },
        partial,
      };
    },
  });
  const hostsQuery = useQuery({
    queryKey: ['aiSecurityAssetHosts', space, hostIds],
    enabled: storeInstalled && !!space && !!hostIds.length,
    queryFn: async ({ signal }) => {
      if (!space) return { hosts: EMPTY_HOSTS, partial: false };
      const ids = hostIds.slice(0, 100);
      const result = await readSources(
        data.search,
        {
          index: getEntityAlias(space),
          size: ids.length,
          query: {
            bool: {
              filter: [
                { term: { 'entity.EngineMetadata.Type': 'host' } },
                { terms: { 'host.id': ids } },
              ],
            },
          },
          _source: [
            'entity.id',
            'entity.risk.calculated_level',
            'entity.risk.calculated_score_norm',
            'asset.criticality',
            'host.id',
            'host.os.name',
            'host.os.version',
            'cloud.provider',
            'cloud.instance.id',
          ],
        },
        signal
      );
      const hosts = new Map<string, HostContext>();
      const byEntityId = new Map<string, HostContext>();
      result.records.forEach((doc) => {
        const id = textField(doc, 'host.id');
        const entityId = textField(doc, 'entity.id');
        if (!id || !entityId) return;
        const host: HostContext = {
          criticality: Object.values(CriticalityLevels).find(
            (level) => level === textField(doc, 'asset.criticality')
          ),
          riskLevel: riskSeverity(textField(doc, 'entity.risk.calculated_level')),
          riskScore: toNumber(get(doc, 'entity.risk.calculated_score_norm')),
          entityId,
          os:
            [textField(doc, 'host.os.name'), textField(doc, 'host.os.version')]
              .filter(Boolean)
              .join(' ') || undefined,
          cloudProvider: textField(doc, 'cloud.provider'),
          instanceId: textField(doc, 'cloud.instance.id'),
        };
        hosts.set(id, host);
        byEntityId.set(entityId, host);
      });
      let partial = result.partial || ids.length < hostIds.length;
      if (byEntityId.size) {
        try {
          const risks = await readSources(
            data.search,
            {
              index: getRiskScoreTimeSeriesIndex(space),
              size: byEntityId.size,
              query: { terms: { 'host.name': [...byEntityId.keys()] } },
              sort: [{ '@timestamp': 'desc' }],
              collapse: { field: 'host.name' },
              _source: [
                'host.name',
                'host.risk.calculated_level',
                'host.risk.calculated_score_norm',
                '@timestamp',
              ],
            },
            signal
          );
          partial ||= risks.partial;
          risks.records.forEach((risk) => {
            const host = byEntityId.get(textField(risk, 'host.name') ?? '');
            if (!host) return;
            const score = toNumber(get(risk, 'host.risk.calculated_score_norm'));
            if (score !== undefined) {
              host.riskLevel = riskSeverity(textField(risk, 'host.risk.calculated_level'));
              host.riskScore = score;
              host.riskTimestamp = textField(risk, '@timestamp');
            }
          });
        } catch (error) {
          if (signal?.aborted) throw error;
          partial = true;
        }
      }
      return { hosts, partial };
    },
  });
  return {
    profile: storeInstalled ? profileQuery.data?.profile : undefined,
    hosts: (storeInstalled && hostsQuery.data?.hosts) || EMPTY_HOSTS,
    partial:
      storeInstalled &&
      (profileQuery.isError ||
        hostsQuery.isError ||
        !!profileQuery.data?.partial ||
        !!hostsQuery.data?.partial),
  };
};
