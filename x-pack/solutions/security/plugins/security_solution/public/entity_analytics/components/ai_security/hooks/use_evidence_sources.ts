/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { AI_AGENTS_QUERY_KEYS } from '../constants';
import { firstString, toNumber, toStringArray } from '../utils';
import { optionalRecords } from './esql';

export interface EvidenceSourceProbe {
  readonly records: number;
  readonly latest?: string;
  readonly isMock: boolean;
}

/** Sources that add evidence to an action and are not AI sources: no session, no asset, no inventory row. */
export const EVIDENCE_SOURCES = ['aws_cloudtrail'] as const;
export type EvidenceSourceId = (typeof EVIDENCE_SOURCES)[number];

const INDEX: Readonly<Record<EvidenceSourceId, (space: string) => string>> = {
  aws_cloudtrail: (space) => `logs-aws.cloudtrail-${space}`,
};

/** What each evidence source sent to this space in the last 30 days. A source with no index reads as no records. */
export const useEvidenceSources = () => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.sourceData, 'evidence', spaceId],
    enabled: !!spaceId,
    queryFn: async ({ signal }) =>
      new Map(
        await Promise.all(
          EVIDENCE_SOURCES.map(async (source) => {
            const { records, failed } = await optionalRecords(
              data.search,
              [
                `FROM ${INDEX[source](spaceId ?? 'default')}`,
                '| WHERE @timestamp >= NOW() - 30 days',
                '| STATS records = COUNT(*), latest = MAX(@timestamp), tags = VALUES(tags)',
              ].join('\n'),
              `evidence_${source}`,
              signal
            );
            const count = toNumber(records[0]?.records) ?? 0;
            const probe: EvidenceSourceProbe | undefined = failed
              ? undefined
              : {
                  records: count,
                  latest: count > 0 ? firstString(records[0]?.latest) : undefined,
                  isMock: toStringArray(records[0]?.tags).includes('poc-mock'),
                };
            return [source, probe] as const;
          })
        )
      ),
  });
};
