/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { normalizeEvidenceSource, type OwnedService } from '../../common/ownership';
import { ownerlessServiceNames } from '../github/find_service_owner';
import type { ObservationInput } from '../ownership/observe';
import type { OwnershipClient } from '../ownership/ownership_client';

/** The systems whose service records say who owns a service, best first. */
const SOURCES = ['PagerDuty', 'Rootly', 'GitHub'];

/** Environment and kind words that say nothing about which service it is. */
const FILLER = new Set([
  'prod',
  'production',
  'staging',
  'stage',
  'dev',
  'svc',
  'service',
  'server',
]);

const words = (name: string): string[] => {
  const all = name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const kept = all.filter((word) => !FILLER.has(word));
  // A name that is nothing but filler keeps its words.
  return kept.length > 0 ? kept : all;
};

/** 0 when the words are the same, 1 when the record's end them, 2 when it holds them. */
const rank = (service: string[], record: string[]): number | undefined => {
  if (service.length === 0 || record.length < service.length) {
    return undefined;
  }
  if (record.length === service.length) {
    return service.every((word, index) => record[index] === word) ? 0 : undefined;
  }
  const at = record.findIndex((_, start) =>
    service.every((word, index) => record[start + index] === word)
  );
  if (at < 0) {
    return undefined;
  }
  return at + service.length === record.length ? 1 : 2;
};

const linkOf = (service: OwnedService): string | undefined => {
  const seen = service.meta?.owner?.observation;
  return seen?.url ?? /https:\/\/[^\s)]+/i.exec(seen?.evidence ?? '')?.[0];
};

/**
 * Services nobody owns, matched by name against the services other systems already know:
 * "shipping" and PagerDuty's "astroshop-shipping" under the Fulfillment team. A record counts when
 * its name ends with (or holds) the service's words, and only when that is unambiguous in its
 * system: two different teams at the best rank means no suggestion. The owner is a suggestion,
 * with the matched record as the evidence.
 */
export const suggestOwnersFromRecords = async ({
  ownership,
  request,
  logger,
}: {
  ownership: OwnershipClient;
  request: KibanaRequest;
  logger: Logger;
}): Promise<{ found: number }> => {
  try {
    const wanted = await ownerlessServiceNames(ownership, request);
    if (wanted.length === 0) {
      return { found: 0 };
    }
    const records = (await ownership.listTeams(request))
      .filter(({ status }) => status !== 'dismissed')
      .flatMap((team) =>
        team.services
          .filter(({ status, source }) => status !== 'dismissed' && SOURCES.includes(source ?? ''))
          .map((service) => ({
            team: team.name,
            source: service.source as string,
            name: service.name,
            words: words(service.name),
            url: linkOf(service),
          }))
      );
    const observations: ObservationInput[] = [];
    for (const name of wanted) {
      const mine = words(name);
      for (const source of SOURCES) {
        const ranked = records
          .filter((record) => record.source === source)
          .map((record) => ({ record, at: rank(mine, record.words) }))
          .filter(
            (match): match is { record: (typeof records)[number]; at: number } =>
              match.at !== undefined
          );
        const best = Math.min(...ranked.map(({ at }) => at));
        const top = ranked.filter(({ at }) => at === best);
        if (top.length === 0 || new Set(top.map(({ record }) => record.team)).size !== 1) {
          continue;
        }
        const { record } = top[0];
        observations.push({
          entity: 'service',
          name,
          field: 'owner',
          value: record.team,
          source,
          evidence: `${source} service ${record.name}${record.url ? ` ${record.url}` : ''}`.slice(
            0,
            500
          ),
          evidence_source: normalizeEvidenceSource(source),
          ...(record.url ? { url: record.url } : {}),
          summary: `Matches the ${source} service ${record.name}`.slice(0, 120),
        });
      }
    }
    if (observations.length > 0) {
      await ownership.observeMany(request, observations);
    }
    return { found: new Set(observations.map(({ name }) => name)).size };
  } catch (error) {
    logger.warn(
      `Matching services to other systems' owners failed: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return { found: 0 };
  }
};
