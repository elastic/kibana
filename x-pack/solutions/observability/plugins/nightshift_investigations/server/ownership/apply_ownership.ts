/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { MetadataFieldValue } from '@kbn/agent-builder-common';
import { splitServices, type Team } from '../../common/ownership';
import { resolveTeam } from './resolve_team';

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
  const known = splitServices(asList(metadata.services));
  const services = splitServices([...incoming, ...known]).slice(0, MAX_SERVICES);

  const patch: Record<string, MetadataFieldValue> = {};
  if (services.join('\n') !== asList(metadata.services).join('\n')) {
    patch.services = services;
  }

  const personSet = metadata.team_set_by_person === true;
  if (!personSet) {
    // The owner teams of the services are assigned directly; a team a person removed stays off.
    const resolved = resolveTeam({
      services,
      teams,
      removed: asList(metadata.removed_teams),
    });
    const currentTeam =
      typeof metadata.team === 'string' && metadata.team ? metadata.team : undefined;
    if (resolved) {
      if (
        resolved.team !== currentTeam ||
        resolved.source !== metadata.team_source ||
        resolved.teams.join('\n') !== asList(metadata.teams).join('\n')
      ) {
        patch.team = resolved.team;
        // Kept for compatibility with the stored field; never shown.
        patch.team_status = 'confirmed';
        patch.team_source = resolved.source;
        patch.teams = resolved.teams;
      }
    } else if (clearWhenUnowned && (currentTeam || asList(metadata.teams).length > 0)) {
      patch.team = '';
      patch.team_status = 'confirmed';
      patch.team_source = '';
      patch.teams = [];
    }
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
