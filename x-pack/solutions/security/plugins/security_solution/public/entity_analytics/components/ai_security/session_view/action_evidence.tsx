/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { esqlRecords, optionalRecords } from '../hooks/esql';
import { SET_UNMAPPED_NULLIFY } from '../../home/entities_grid/queries/esql';
import { firstString, toNumber, toStringArray } from '../utils';
import type { RecordRef } from './action_model';
import { Code } from './code_word';

const ID = 'xpack.securitySolution.entityAnalytics.aiSecurity.actionEvidence';
const t = (id: string, defaultMessage: string, values?: Record<string, string | number>) =>
  i18n.translate(`${ID}.${id}`, { defaultMessage, values });

const SHOWN = 6;
const MAX_ROWS = 50;
/** An S3 request is recorded a few seconds after the command starts. A candidate is looked for in this span. */
const BEFORE_MS = 60_000;
const AFTER_MS = 15 * 60_000;

const quote = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// ---------------------------------------------------------------- what the machine observed

export interface ObservedEvent extends RecordRef {
  readonly timestamp: string;
  readonly kind: 'file' | 'network';
  readonly action: string;
  readonly process?: string;
  readonly path?: string;
  readonly address?: string;
  readonly port?: number;
  readonly domain?: string;
}

export const FILE_ACTIONS: Readonly<Record<string, string>> = {
  creation: t('file.creation', 'Created'),
  modification: t('file.modification', 'Changed'),
  overwrite: t('file.overwrite', 'Overwrote'),
  rename: t('file.rename', 'Renamed'),
  deletion: t('file.deletion', 'Deleted'),
};

/** The words for one observed event, from the fields Defend recorded and no more. */
export const describeObserved = (event: ObservedEvent): string => {
  if (event.kind === 'file') {
    return `${FILE_ACTIONS[event.action] ?? event.action} ${event.path ?? ''}`.trim();
  }
  const where =
    event.address && event.port !== undefined ? `${event.address}:${event.port}` : event.address;
  return t('network.connected', 'Connected to {to}', {
    to: event.domain && where ? `${event.domain} (${where})` : (event.domain ?? where ?? ''),
  });
};

/**
 * The file and network events Defend recorded for these processes, found by the process entity ID alone. A DNS
 * lookup is left out: it names a host the process then connected to, which has its own event.
 */
export const useObservedEvents = (entityIds: readonly string[]) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: ['ai-agent-action-observed', spaceId, entityIds],
    enabled: !!spaceId && entityIds.length > 0,
    queryFn: async ({ signal }): Promise<readonly ObservedEvent[]> => {
      const space = spaceId ?? 'default';
      const rows = await esqlRecords(
        data.search,
        [
          SET_UNMAPPED_NULLIFY,
          `FROM logs-endpoint*.events.file-${space}, logs-endpoint*.events.network-${space} METADATA _id, _index`,
          `| WHERE process.entity_id IN (${entityIds.map(quote).join(', ')})`,
          '| EVAL is_network = data_stream.dataset == "endpoint.events.network"',
          '| WHERE NOT (is_network AND (MV_CONTAINS(event.action, "lookup_requested") OR MV_CONTAINS(event.action, "lookup_result")))',
          '| KEEP @timestamp, _id, _index, is_network, event.action, process.name, file.path, destination.ip, destination.port, dns.question.name',
          '| SORT @timestamp ASC',
          `| LIMIT ${MAX_ROWS}`,
        ].join('\n'),
        'action_observed',
        signal
      );
      return rows.flatMap((row): ObservedEvent[] => {
        const id = firstString(row._id);
        const index = firstString(row._index);
        const timestamp = firstString(row['@timestamp']);
        if (!id || !index || !timestamp) return [];
        return [
          {
            id,
            index,
            timestamp,
            kind: row.is_network === true ? 'network' : 'file',
            action: toStringArray(row['event.action'])[0] ?? '',
            process: firstString(row['process.name']),
            path: firstString(row['file.path']),
            address: firstString(row['destination.ip']),
            port: toNumber(row['destination.port']),
            domain: firstString(row['dns.question.name']),
          },
        ];
      });
    },
  });
};

// ---------------------------------------------------------------- a possible effect at the target

export interface CandidateEffect extends RecordRef {
  readonly timestamp: string;
  readonly action: string;
  readonly principal?: string;
  readonly objects: readonly string[];
  readonly isMock: boolean;
}

/** The S3 bucket a command names, as `s3://bucket/...`. */
export const getS3Bucket = (command: string | undefined): string | undefined =>
  command?.match(/s3:\/\/([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])/i)?.[1];

/**
 * CloudTrail S3 delete requests on the bucket the command names, in a short span after the command started. The
 * build server's events carry no cloud identity, so nothing here is shared with them but the bucket and the time:
 * this is a candidate, and it never says what happened.
 */
export const useCandidateEffects = (bucket: string | undefined, time: string) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  const at = Date.parse(time);
  return useQuery({
    queryKey: ['ai-agent-action-cloudtrail', spaceId, bucket, time],
    enabled: !!spaceId && !!bucket && !Number.isNaN(at),
    queryFn: async ({ signal }): Promise<readonly CandidateEffect[]> => {
      const { records } = await optionalRecords(
        data.search,
        [
          SET_UNMAPPED_NULLIFY,
          `FROM logs-aws.cloudtrail-${spaceId ?? 'default'} METADATA _id, _index`,
          `| WHERE @timestamp >= ${quote(new Date(at - BEFORE_MS).toISOString())}`,
          `    AND @timestamp <= ${quote(new Date(at + AFTER_MS).toISOString())}`,
          '    AND (event.action == "DeleteObject" OR event.action == "DeleteObjects")',
          `    AND MV_CONTAINS(aws.cloudtrail.resources.arn, ${quote(`arn:aws:s3:::${bucket}`)})`,
          '| KEEP @timestamp, _id, _index, event.action, user_agent.original, aws.cloudtrail.user_identity.arn, aws.cloudtrail.resources.arn, tags',
          '| SORT @timestamp ASC',
          '| LIMIT 20',
        ].join('\n'),
        'action_cloudtrail',
        signal
      );
      return records.flatMap((row): CandidateEffect[] => {
        const id = firstString(row._id);
        const index = firstString(row._index);
        const timestamp = firstString(row['@timestamp']);
        if (!id || !index || !timestamp) return [];
        return [
          {
            id,
            index,
            timestamp,
            action: firstString(row['event.action']) ?? '',
            principal: firstString(row['aws.cloudtrail.user_identity.arn']),
            objects: toStringArray(row['aws.cloudtrail.resources.arn']).filter((arn) =>
              arn.startsWith(`arn:aws:s3:::${bucket}/`)
            ),
            isMock: toStringArray(row.tags).includes('poc-mock'),
          },
        ];
      });
    },
  });
};

/** A short sentence for the Outcome row: what CloudTrail may show, never what happened. */
export const describeCandidates = (count: number): string =>
  t(
    'candidate.short',
    'Possible: {count, plural, one {# S3 delete request} other {# S3 delete requests}}',
    { count }
  );

export const CANDIDATE_CAPTION = t(
  'candidate.caption',
  'The build server and CloudTrail share no ID, so the delete requests are a candidate and not a confirmed result.'
);

/** The rows of the evidence list for what the machine observed, folded past `SHOWN` until asked for. */
export const SHOWN_OBSERVED = SHOWN;

/** The words of an evidence row for an observed event, with the path or address in code. */
export const describeObservedParts = (event: ObservedEvent): React.ReactNode => {
  if (event.kind === 'file') {
    return (
      <>
        {FILE_ACTIONS[event.action] ?? event.action} <Code>{event.path ?? ''}</Code>
      </>
    );
  }
  const where =
    event.address && event.port !== undefined ? `${event.address}:${event.port}` : event.address;
  return (
    <>
      {t('network.connectedTo', 'Connected to')} <Code>{event.domain ?? where ?? ''}</Code>
      {event.domain && where ? ` (${where})` : ''}
    </>
  );
};
