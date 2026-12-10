/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { SEEN_IN_ELASTICSEARCH, type ServiceRecord } from '../../common/ownership';
import type { ObservationInput } from '../ownership/observe';
import type { OwnershipClient } from '../ownership/ownership_client';

/** At least this many neighbours must have an owner before their team is suggested. */
const MIN_NEIGHBOURS = 2;
/** And at least this share of them must agree. */
const MIN_AGREEMENT = 0.7;

/** What a service shares with its neighbours: a Kubernetes namespace (with its cluster). */
const placesOf = (service: ServiceRecord): string[] =>
  (service.locations ?? [])
    .filter(({ namespace }) => Boolean(namespace))
    .map(({ cluster, namespace }) => `${cluster ?? ''}/${namespace}`);

interface Place {
  /** Owner team (display name) -> services of that team here. */
  owners: Map<string, string[]>;
  members: number;
}

/**
 * Owner-less services that run beside owned ones: when most of the owned services in the same
 * namespace belong to one team, that team is a good guess for the rest. It is a suggestion, with
 * the evidence saying how many neighbours agree. Never throws.
 */
export const suggestOwnersByLocation = async ({
  ownership,
  request,
  logger,
}: {
  ownership: OwnershipClient;
  request: KibanaRequest;
  logger: Logger;
}): Promise<{ found: number }> => {
  try {
    const services = (await ownership.listServices(request)).filter(
      ({ status }) => status !== 'dismissed'
    );
    const places = new Map<string, Place>();
    for (const service of services) {
      for (const key of placesOf(service)) {
        const place = places.get(key) ?? { owners: new Map(), members: 0 };
        place.members += 1;
        if (service.owner && service.owner.status !== 'dismissed') {
          const list = place.owners.get(service.owner.name) ?? [];
          list.push(service.name);
          place.owners.set(service.owner.name, list);
        }
        places.set(key, place);
      }
    }
    const observations: ObservationInput[] = [];
    for (const service of services) {
      if (service.owner && service.owner.status !== 'dismissed') {
        continue;
      }
      // The best-agreeing place wins; a tie between places for different teams means no guess.
      let best: { team: string; agree: number; total: number; place: string } | undefined;
      let conflict = false;
      for (const key of placesOf(service)) {
        const place = places.get(key);
        if (!place) {
          continue;
        }
        const total = [...place.owners.values()].reduce((sum, list) => sum + list.length, 0);
        if (total < MIN_NEIGHBOURS) {
          continue;
        }
        const [team, members] = [...place.owners.entries()].sort(
          (a, b) => b[1].length - a[1].length
        )[0];
        if (members.length / total < MIN_AGREEMENT) {
          continue;
        }
        if (best && best.team !== team) {
          conflict = true;
        }
        if (!best || members.length > best.agree) {
          best = { team, agree: members.length, total, place: key.split('/')[1] ?? key };
        }
      }
      if (!best || conflict) {
        continue;
      }
      observations.push({
        entity: 'service',
        name: service.name,
        field: 'owner',
        value: best.team,
        source: 'Nightshift',
        evidence_source: SEEN_IN_ELASTICSEARCH,
        evidence: `${best.agree} of ${best.total} owned services in namespace ${best.place} belong to ${best.team}.`,
        summary:
          `Runs beside ${best.team}'s services (${best.agree} of ${best.total} in ${best.place})`.slice(
            0,
            120
          ),
      });
    }
    if (observations.length > 0) {
      await ownership.observeMany(request, observations);
    }
    return { found: observations.length };
  } catch (error) {
    logger.warn(
      `Suggesting owners from where services run failed: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return { found: 0 };
  }
};
