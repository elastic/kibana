/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { MetadataFieldValue } from '@kbn/agent-builder-common';
import type { Team } from '../../common/ownership';
import { normalizeService, resolveTeam, suggestTeams } from './resolve_team';

/** The part of Agent Builder's conversation client this needs. */
export interface OwnershipConversations {
  get: (id: string) => Promise<{ metadata?: Record<string, unknown> }>;
  patchMetadata: (id: string, patch: Record<string, MetadataFieldValue>) => Promise<unknown>;
}

const MAX_SERVICES = 20;

const asList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

export interface AppliedOwnership {
  changed: boolean;
  /** A person chose this team, so only the services were merged. */
  skippedPersonSet: boolean;
  team?: string;
}

/**
 * Sets an investigation's services and owning team from the ownership records. A team a person
 * chose is never touched. `clearWhenUnowned` removes an automatically set team whose service no
 * longer has an owner (used when ownership changes), so a stale team does not linger.
 */
export const applyOwnership = async ({
  conversations,
  conversationId,
  services: incoming,
  teams,
  clearWhenUnowned = false,
  logger,
}: {
  conversations: OwnershipConversations;
  conversationId: string;
  /** Services in priority order. They are put ahead of the ones already recorded. */
  services: readonly string[];
  teams: readonly Team[];
  clearWhenUnowned?: boolean;
  logger?: Logger;
}): Promise<AppliedOwnership> => {
  const { metadata = {} } = await conversations.get(conversationId);
  const known = asList(metadata.services);
  const services = [
    ...new Set([...incoming, ...known].map(normalizeService).filter(Boolean)),
  ].slice(0, MAX_SERVICES);

  const patch: Record<string, MetadataFieldValue> = {};
  if (services.join('\n') !== known.join('\n')) {
    patch.services = services;
  }

  const personSet = metadata.team_set_by_person === true;
  if (!personSet) {
    const resolved = resolveTeam({ services, teams });
    const currentTeam =
      typeof metadata.team === 'string' && metadata.team ? metadata.team : undefined;
    if (resolved) {
      if (
        resolved.team !== currentTeam ||
        resolved.status !== metadata.team_status ||
        resolved.source !== metadata.team_source
      ) {
        patch.team = resolved.team;
        patch.team_status = resolved.status;
        patch.team_source = resolved.source;
      }
    } else if (clearWhenUnowned && currentTeam) {
      patch.team = '';
      patch.team_status = 'suggested';
      patch.team_source = '';
    }
  }

  // Every owning team is offered, minus the ones already added or dismissed by a person.
  // The main team is shown on its own, so it is not suggested as well.
  const mainTeam = typeof patch.team === 'string' ? patch.team : metadata.team;
  const excluded = new Set([
    ...asList(metadata.teams),
    ...asList(metadata.removed_teams),
    ...(typeof mainTeam === 'string' && mainTeam ? [mainTeam] : []),
  ]);
  const suggestions = suggestTeams({ services, teams }).filter((slug) => !excluded.has(slug));
  if (suggestions.join('\n') !== asList(metadata.team_suggestions).join('\n')) {
    patch.team_suggestions = suggestions;
  }

  if (Object.keys(patch).length === 0) {
    return { changed: false, skippedPersonSet: personSet };
  }
  try {
    await conversations.patchMetadata(conversationId, patch);
  } catch (error) {
    logger?.warn(
      `Could not apply ownership to investigation ${conversationId}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return { changed: false, skippedPersonSet: personSet };
  }
  return {
    changed: true,
    skippedPersonSet: personSet,
    ...(typeof patch.team === 'string' && patch.team ? { team: patch.team } : {}),
  };
};
