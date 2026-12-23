/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';

export type HistoryLine = readonly [field: string, text: string];

const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const ENTITY_FIELDS = [
  'user.name',
  'okta.actor.alternate_id',
  'aws.cloudtrail.user_identity.arn',
  'github.actor',
  'kubernetes.audit.user.username',
  'host.name',
];
const ADDRESS_FIELDS = ['source.ip', 'okta.client.ip', 'github.actor_ip'];
const AGENT_FIELD = 'user_agent.original';

const valueOf = (alert: CorpusRecord['alert'], fields: readonly string[]): string | undefined => {
  const found = fields.map((field) => alert[field]).find((value) => value !== undefined);
  return found === undefined || found === '' ? undefined : String(found);
};

const stampOf = (record: CorpusRecord): number => Date.parse(String(record.alert['@timestamp']));

export const corpusHistoryLinesOf = (corpus: CorpusRecord[]): Map<string, HistoryLine[]> => {
  const keyed = corpus.map((record) => {
    const entity = valueOf(record.alert, ENTITY_FIELDS);
    const address = valueOf(record.alert, ADDRESS_FIELDS);
    const agent = valueOf(record.alert, [AGENT_FIELD]);
    return {
      record,
      stamp: stampOf(record),
      sameEntity: entity === undefined ? undefined : `${record.rule.uuid}|${entity}`,
      sameAddress: address === undefined ? undefined : `${record.rule.uuid}|${address}`,
      sameAgent: entity === undefined || agent === undefined ? undefined : `${entity}|${agent}`,
    };
  });
  const groups = (pick: (entry: (typeof keyed)[number]) => string | undefined) => {
    const byKey = new Map<string, number[]>();
    for (const entry of keyed) {
      const key = pick(entry);
      if (key !== undefined) byKey.set(key, [...(byKey.get(key) ?? []), entry.stamp]);
    }
    return byKey;
  };
  const entity = groups((entry) => entry.sameEntity);
  const address = groups((entry) => entry.sameAddress);
  const agent = groups((entry) => entry.sameAgent);
  const earlier = (stamps: number[] | undefined, at: number): number =>
    (stamps ?? []).filter((stamp) => stamp < at && stamp >= at - WINDOW_MS).length;
  return new Map(
    keyed.map((entry): [string, HistoryLine[]] => [
      entry.record.id,
      [
        ...(entry.sameEntity
          ? [
              [
                'history.same_user_this_rule_30d',
                String(earlier(entity.get(entry.sameEntity), entry.stamp)),
              ] as const,
            ]
          : []),
        ...(entry.sameAddress
          ? [
              [
                'history.same_source_ip_this_rule_30d',
                String(earlier(address.get(entry.sameAddress), entry.stamp)),
              ] as const,
            ]
          : []),
        ...(entry.sameAgent
          ? [
              [
                'history.same_user_agent_for_this_user_30d',
                String(earlier(agent.get(entry.sameAgent), entry.stamp)),
              ] as const,
            ]
          : []),
      ],
    ])
  );
};
