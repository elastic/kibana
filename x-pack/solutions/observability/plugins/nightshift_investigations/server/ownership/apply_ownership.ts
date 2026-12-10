/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { MetadataFieldValue } from '@kbn/agent-builder-common';
import {
  parseTeamRoles,
  serializeTeamRoles,
  type InvestigationTeamRole,
} from '@kbn/agentic-investigations-plugin/common';
import { splitServices, type Team } from '../../common/ownership';
import type { OwnershipClient } from './ownership_client';
import { resolveRouting } from './routing';

/** What routing reads from the ownership records: teams, recorded services and the fallback. */
export const readRoutingInputs = async (
  ownership: Pick<OwnershipClient, 'listTeams'> &
    Partial<Pick<OwnershipClient, 'listServices' | 'getFallbackTeam'>>,
  request: KibanaRequest
) => {
  const [teams, services, fallbackTeam] = await Promise.all([
    ownership.listTeams(request),
    ownership.listServices?.(request).catch(() => []) ?? [],
    ownership.getFallbackTeam?.(request).catch(() => undefined),
  ]);
  return { teams, knownServices: services.map(({ name }) => name), fallbackTeam };
};

/** The part of Agent Builder's conversation client this needs. */
export interface OwnershipConversations {
  get: (id: string) => Promise<{ metadata?: Record<string, unknown>; created_at?: string }>;
  patchMetadata: (id: string, patch: Record<string, MetadataFieldValue>) => Promise<unknown>;
}

const MAX_SERVICES = 20;

export const asList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

const sameList = (a: readonly string[], b: readonly string[]) => a.join('\n') === b.join('\n');

export interface AppliedOwnership {
  changed: boolean;
  /** A person chose this team, so only the services and affected teams were merged. */
  skippedPersonSet: boolean;
  team?: string;
}

/**
 * Owner links accepted after the investigation began do not route it: accepting a link never
 * re-routes an investigation that already exists. Such a link counts as suggested here, so the
 * investigation shows it for a person to confirm.
 */
const asOfInvestigation = (teams: readonly Team[], since: string | undefined): Team[] =>
  since
    ? teams.map((team) => ({
        ...team,
        services: team.services.map((owned) =>
          owned.accepted?.at && owned.accepted.at > since
            ? { ...owned, status: 'suggested' as const }
            : owned
        ),
      }))
    : [...teams];

/**
 * Sets an investigation's services, its responsible team and its affected teams from the
 * ownership records. Only the accepted owner of an alerted-on service makes a team responsible (or
 * the space's fallback team when there is none); owners of impacted services are affected, for
 * their information. A team a person chose is never touched. `clearWhenUnowned` removes an
 * automatically set responsible team that no longer applies.
 */
export const applyOwnership = async ({
  conversations,
  conversationId,
  subjectServices,
  impactServices = [],
  teams,
  knownServices,
  fallbackTeam,
  clearWhenUnowned = false,
  logger,
  now = new Date(),
}: {
  conversations: OwnershipConversations;
  conversationId: string;
  /** The alerted-on services, in order. Only their accepted owners route. */
  subjectServices: readonly string[];
  /** Impacted services and the ones the findings name; their owners are affected. */
  impactServices?: readonly string[];
  teams: readonly Team[];
  knownServices?: readonly string[];
  fallbackTeam?: string;
  clearWhenUnowned?: boolean;
  logger?: Logger;
  now?: Date;
}): Promise<AppliedOwnership> => {
  const { metadata = {}, created_at: createdAt } = await conversations.get(conversationId);
  const known = splitServices(asList(metadata.services));
  const services = splitServices([...subjectServices, ...impactServices, ...known]).slice(
    0,
    MAX_SERVICES
  );

  const patch: Record<string, MetadataFieldValue> = {};
  // A person chose causal/impacted services: keep that list; only refresh team roles below.
  if (metadata.services_set_by_person !== true && !sameList(services, asList(metadata.services))) {
    patch.services = services;
  }

  const removed = asList(metadata.removed_teams);
  const decision = resolveRouting({
    subjectServices,
    impactServices: [...impactServices, ...asList(metadata.impacted_services)],
    teams: asOfInvestigation(teams, createdAt),
    knownServices,
    fallbackTeam,
    removed,
    // An alert that names no service still gets its first service's owner suggested.
    suggestFor: services[0],
    // Where the problem originates: its owner is the suggested responsible team, never routed.
    causalServices: asList(metadata.causal_services),
    now,
  });

  const storedRoles = parseTeamRoles(asList(metadata.team_roles));
  const currentTeam =
    typeof metadata.team === 'string' && metadata.team ? metadata.team : undefined;
  const currentTeams = asList(metadata.teams);
  const personSet = metadata.team_set_by_person === true;

  // Responsible: the rule's answer, unless a person chose, or nothing applies now and the team
  // already set is kept (only `clearWhenUnowned` clears it).
  let responsible: InvestigationTeamRole[];
  const keepCurrent =
    personSet ||
    (decision.responsible.length === 0 &&
      !clearWhenUnowned &&
      (currentTeam !== undefined || currentTeams.length > 0));
  if (keepCurrent) {
    responsible = storedRoles.filter(({ role }) => role === 'responsible');
  } else {
    responsible = decision.responsible;
    const slugs = responsible.map(({ team_id: id }) => id);
    const changedTeam =
      (slugs[0] ?? '') !== (currentTeam ?? '') ||
      !sameList(slugs, currentTeams) ||
      (decision.source ?? '') !== (metadata.team_source ?? '');
    if (changedTeam) {
      patch.team = slugs[0] ?? '';
      // Kept for compatibility with the stored field; never shown.
      patch.team_status = 'confirmed';
      patch.team_source = decision.source ?? '';
      patch.teams = slugs;
    }
    if (decision.state !== metadata.routing) {
      patch.routing = decision.state;
    }
    const suggested = decision.suggested.map(({ team }) => team);
    if (!sameList(suggested, asList(metadata.suggested_owners))) {
      patch.suggested_owners = suggested;
    }
  }

  // Affected: owners of the impacted services, never a responsible team. A team a person handed
  // the investigation away from stays affected with its note.
  const responsibleIds = new Set(responsible.map(({ team_id: id }) => id));
  const kept = storedRoles.filter(
    (role) =>
      role.role === 'affected' &&
      role.set_by === 'person' &&
      !responsibleIds.has(role.team_id) &&
      !removed.includes(role.team_id)
  );
  const affected = [
    ...kept,
    ...decision.affected.filter(
      ({ team_id: id }) =>
        !responsibleIds.has(id) && !kept.some(({ team_id: keptId }) => keptId === id)
    ),
  ];
  const roles = [...responsible, ...affected];
  // `set_at` changes on every pass, so the comparison leaves it out.
  const comparable = (list: InvestigationTeamRole[]) =>
    list.map(({ set_at: _at, ...rest }) => JSON.stringify(rest));
  if (!sameList(comparable(roles), comparable(storedRoles))) {
    patch.team_roles = serializeTeamRoles(roles);
  }
  const affectedSlugs = affected.map(({ team_id: id }) => id);
  if (!sameList(affectedSlugs, asList(metadata.affected_teams))) {
    patch.affected_teams = affectedSlugs;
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
