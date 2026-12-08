/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, KibanaRequest, SavedObject } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { SECURITY_EXTENSION_ID } from '@kbn/core-saved-objects-server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import { getUserDisplayName } from '@kbn/user-profile-components/server';
import {
  MAX_ALIASES,
  MAX_HISTORY,
  MAX_NAME_LENGTH,
  MAX_SERVICES_PER_TEAM,
  MAX_TEAMS,
  teamSlug,
  type OwnershipStatus,
  type ServiceOwnerResponse,
  type Team,
  type TeamDestinations,
} from '../../common/ownership';
import {
  NIGHTSHIFT_OWNERSHIP_SO_ID,
  NIGHTSHIFT_OWNERSHIP_SO_TYPE,
  type NightshiftOwnershipAttributes,
} from '../saved_objects/ownership_saved_object';

export class OwnershipNotFoundError extends Error {}
export class OwnershipValidationError extends Error {}

export interface OwnershipClientDeps {
  savedObjects?: CoreStart['savedObjects'];
  spaces?: SpacesPluginStart;
  security?: CoreStart['security'];
}

export interface TeamInput {
  name?: string;
  aliases?: string[];
  reached_via?: string;
  destinations?: TeamDestinations;
  status?: OwnershipStatus;
  source?: string;
}

export interface OwnershipClient {
  listTeams(request: KibanaRequest): Promise<Team[]>;
  getTeam(request: KibanaRequest, slug: string): Promise<Team>;
  /** Creates the team (from `name`) or updates the given fields. */
  upsertTeam(request: KibanaRequest, slug: string | undefined, input: TeamInput): Promise<Team>;
  deleteTeam(request: KibanaRequest, slug: string): Promise<void>;
  /**
   * Makes `team` an owner of `service`. A confirmed owner replaces other owners of the service;
   * a suggestion is added next to them.
   */
  setServiceOwner(
    request: KibanaRequest,
    service: string,
    team: string,
    options?: { status?: OwnershipStatus; source?: string }
  ): Promise<Team>;
  confirmService(request: KibanaRequest, team: string, service: string): Promise<Team>;
  removeService(request: KibanaRequest, team: string, service: string): Promise<Team>;
  ownersOf(request: KibanaRequest, service: string): Promise<ServiceOwnerResponse>;
  /**
   * Adds teams and the services they own in one write, for seeding from another tool or a file.
   * Nothing a person confirmed is changed: an existing team keeps its status and details, and a
   * service already owned (confirmed or not) by a team is left where it is.
   */
  importTeams(
    request: KibanaRequest,
    teams: TeamImport[]
  ): Promise<{ teams: number; services: number }>;
}

export interface TeamImport extends TeamInput {
  name: string;
  services?: string[];
}

const sameService = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const createOwnershipClient = ({
  getDeps,
}: {
  getDeps: () => OwnershipClientDeps;
}): OwnershipClient => {
  const getSpaceId = (request: KibanaRequest): string =>
    getDeps().spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID;

  // Access is authorized by the route privileges, so the security extension is skipped.
  const getClient = (request: KibanaRequest) => {
    const { savedObjects } = getDeps();
    if (!savedObjects) {
      throw new Error('savedObjects is not available — plugin start() has not been called');
    }
    return savedObjects
      .getScopedClient(request, {
        excludedExtensions: [SECURITY_EXTENSION_ID],
        includedHiddenTypes: [NIGHTSHIFT_OWNERSHIP_SO_TYPE],
      })
      .asScopedToNamespace(getSpaceId(request));
  };

  const read = async (
    request: KibanaRequest
  ): Promise<SavedObject<NightshiftOwnershipAttributes> | undefined> => {
    try {
      return await getClient(request).get<NightshiftOwnershipAttributes>(
        NIGHTSHIFT_OWNERSHIP_SO_TYPE,
        NIGHTSHIFT_OWNERSHIP_SO_ID
      );
    } catch (error) {
      if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  };

  const actor = (request: KibanaRequest): string => {
    const user = getDeps().security?.authc.getCurrentUser(request);
    return user ? getUserDisplayName(user) : 'unknown';
  };

  /** Read, change, write with the version read, retrying once if someone wrote in between. */
  const update = async (
    request: KibanaRequest,
    mutate: (teams: Team[], by: string) => Team | undefined
  ): Promise<Team | undefined> => {
    const by = actor(request);
    for (let attempt = 0; attempt < 2; attempt++) {
      const existing = await read(request);
      const teams: Team[] = structuredClone(existing?.attributes.teams ?? []);
      const result = mutate(teams, by);
      if (teams.length > MAX_TEAMS) {
        throw new OwnershipValidationError(`At most ${MAX_TEAMS} teams.`);
      }
      try {
        if (existing) {
          await getClient(request).update<NightshiftOwnershipAttributes>(
            NIGHTSHIFT_OWNERSHIP_SO_TYPE,
            NIGHTSHIFT_OWNERSHIP_SO_ID,
            { teams },
            { version: existing.version, refresh: 'wait_for' }
          );
        } else {
          await getClient(request).create<NightshiftOwnershipAttributes>(
            NIGHTSHIFT_OWNERSHIP_SO_TYPE,
            { teams },
            { id: NIGHTSHIFT_OWNERSHIP_SO_ID, refresh: 'wait_for' }
          );
        }
        return result;
      } catch (error) {
        if (attempt === 0 && SavedObjectsErrorHelpers.isConflictError(error)) {
          continue;
        }
        throw error;
      }
    }
    return undefined;
  };

  const find = (teams: Team[], slug: string): Team => {
    const team = teams.find((t) => t.slug === slug);
    if (!team) {
      throw new OwnershipNotFoundError(`No team "${slug}".`);
    }
    return team;
  };

  const record = (team: Team, by: string, change: string) => {
    team.history = [{ at: new Date().toISOString(), by, change }, ...(team.history ?? [])].slice(
      0,
      MAX_HISTORY
    );
  };

  const cleanAliases = (aliases: string[] | undefined) =>
    [...new Set((aliases ?? []).map((a) => a.trim()).filter(Boolean))].slice(0, MAX_ALIASES);

  return {
    listTeams: async (request) =>
      [...((await read(request))?.attributes.teams ?? [])].sort((a, b) =>
        a.name.localeCompare(b.name)
      ),

    getTeam: async (request, slug) => find((await read(request))?.attributes.teams ?? [], slug),

    upsertTeam: async (request, slug, input) =>
      (await update(request, (teams, by) => {
        const key = slug ?? (input.name ? teamSlug(input.name) : '');
        if (!key) {
          throw new OwnershipValidationError('A team needs a name.');
        }
        let team = teams.find((t) => t.slug === key);
        if (!team) {
          if (!input.name?.trim()) {
            throw new OwnershipValidationError('A new team needs a name.');
          }
          team = {
            slug: key,
            name: input.name.trim().slice(0, MAX_NAME_LENGTH),
            status: input.status ?? 'confirmed',
            ...(input.source ? { source: input.source } : {}),
            aliases: cleanAliases(input.aliases),
            ...(input.reached_via ? { reached_via: input.reached_via.trim() } : {}),
            services: [],
            history: [],
          };
          teams.push(team);
          record(team, by, `created the team${input.status === 'suggested' ? ' (suggested)' : ''}`);
          return team;
        }
        const changes: string[] = [];
        if (input.name !== undefined && input.name.trim() && input.name.trim() !== team.name) {
          changes.push(`renamed from "${team.name}" to "${input.name.trim()}"`);
          team.name = input.name.trim().slice(0, MAX_NAME_LENGTH);
        }
        if (input.aliases !== undefined) {
          team.aliases = cleanAliases(input.aliases);
          changes.push('updated the other names');
        }
        if (input.reached_via !== undefined && input.reached_via.trim() !== team.reached_via) {
          team.reached_via = input.reached_via.trim() || undefined;
          changes.push('changed where the team is reached');
        }
        if (input.destinations !== undefined) {
          const next: TeamDestinations = {
            ...(input.destinations.slack_channel?.trim()
              ? { slack_channel: input.destinations.slack_channel.trim() }
              : {}),
            ...(input.destinations.pagerduty_routing_key?.trim()
              ? { pagerduty_routing_key: input.destinations.pagerduty_routing_key.trim() }
              : {}),
          };
          team.destinations = Object.keys(next).length > 0 ? next : undefined;
          changes.push('changed where its investigations are sent');
        }
        if (input.status !== undefined && input.status !== team.status) {
          team.status = input.status;
          changes.push(
            input.status === 'confirmed' ? 'confirmed the team' : 'marked the team as suggested'
          );
        }
        if (changes.length > 0) {
          record(team, by, changes.join('; '));
        }
        return team;
      }))!,

    deleteTeam: async (request, slug) => {
      await update(request, (teams) => {
        find(teams, slug);
        teams.splice(
          teams.findIndex((t) => t.slug === slug),
          1
        );
        return undefined;
      });
    },

    setServiceOwner: async (request, service, slug, options = {}) =>
      (await update(request, (teams, by) => {
        const name = service.trim();
        if (!name) {
          throw new OwnershipValidationError('A service needs a name.');
        }
        const status = options.status ?? 'confirmed';
        const team = find(teams, slug);
        // A confirmed owner is the owner: it replaces whoever else held the service.
        if (status === 'confirmed') {
          for (const other of teams) {
            if (other.slug !== slug && other.services.some((s) => sameService(s.name, name))) {
              other.services = other.services.filter((s) => !sameService(s.name, name));
              record(other, by, `${name} moved to ${team.name}`);
            }
          }
        }
        const existing = team.services.find((s) => sameService(s.name, name));
        if (existing) {
          if (status === 'confirmed' && existing.status !== 'confirmed') {
            existing.status = 'confirmed';
            existing.source = 'person';
            record(team, by, `confirmed ${existing.name}`);
          }
        } else {
          if (team.services.length >= MAX_SERVICES_PER_TEAM) {
            throw new OwnershipValidationError(
              `A team can own at most ${MAX_SERVICES_PER_TEAM} services.`
            );
          }
          team.services.push({
            name,
            status,
            source: options.source ?? (status === 'confirmed' ? 'person' : undefined),
          });
          team.services.sort((a, b) => a.name.localeCompare(b.name));
          record(team, by, `${status === 'confirmed' ? 'added' : 'suggested'} ${name}`);
        }
        return team;
      }))!,

    confirmService: async (request, slug, service) =>
      (await update(request, (teams, by) => {
        const team = find(teams, slug);
        const owned = team.services.find((s) => sameService(s.name, service));
        if (!owned) {
          throw new OwnershipNotFoundError(`${team.name} does not list ${service}.`);
        }
        owned.status = 'confirmed';
        owned.source = 'person';
        // Confirming settles the service: other teams' suggestions for it are dropped.
        for (const other of teams) {
          if (other.slug !== slug) {
            other.services = other.services.filter((s) => !sameService(s.name, service));
          }
        }
        record(team, by, `confirmed ${owned.name}`);
        return team;
      }))!,

    removeService: async (request, slug, service) =>
      (await update(request, (teams, by) => {
        const team = find(teams, slug);
        const before = team.services.length;
        team.services = team.services.filter((s) => !sameService(s.name, service));
        if (team.services.length !== before) {
          record(team, by, `removed ${service}`);
        }
        return team;
      }))!,

    importTeams: async (request, incoming) => {
      let addedTeams = 0;
      let addedServices = 0;
      await update(request, (teams, by) => {
        addedTeams = 0;
        addedServices = 0;
        for (const input of incoming) {
          const slug = teamSlug(input.name);
          if (!slug) {
            continue;
          }
          let team = teams.find((t) => t.slug === slug);
          if (!team) {
            team = {
              slug,
              name: input.name.trim().slice(0, MAX_NAME_LENGTH),
              status: input.status ?? 'suggested',
              ...(input.source ? { source: input.source } : {}),
              aliases: cleanAliases(input.aliases),
              ...(input.reached_via ? { reached_via: input.reached_via.trim() } : {}),
              services: [],
              history: [],
            };
            teams.push(team);
            record(team, by, `imported the team${input.source ? ` from ${input.source}` : ''}`);
            addedTeams += 1;
          } else {
            // A team that is already there keeps its status and services; it only learns the
            // other names it goes by (e.g. "Rootly: Opex Team").
            const merged = cleanAliases([...team.aliases, ...(input.aliases ?? [])]);
            if (merged.length > team.aliases.length) {
              team.aliases = merged;
              record(team, by, `added names from ${input.source ?? 'an import'}`);
            }
          }
          const owned = (name: string) =>
            teams.some((t) => t.services.some((s) => sameService(s.name, name)));
          const fresh = [...new Set((input.services ?? []).map((s) => s.trim()).filter(Boolean))]
            .filter((name) => !owned(name))
            .slice(0, MAX_SERVICES_PER_TEAM - team.services.length);
          for (const name of fresh) {
            team.services.push({
              name,
              status: input.status ?? 'suggested',
              ...(input.source ? { source: input.source } : {}),
            });
          }
          if (fresh.length > 0) {
            team.services.sort((a, b) => a.name.localeCompare(b.name));
            record(
              team,
              by,
              `imported ${fresh.length} services${input.source ? ` from ${input.source}` : ''}`
            );
            addedServices += fresh.length;
          }
        }
        return undefined;
      });
      return { teams: addedTeams, services: addedServices };
    },

    ownersOf: async (request, service) => {
      const teams = (await read(request))?.attributes.teams ?? [];
      const owners = teams.flatMap((team) =>
        team.services
          .filter((s) => sameService(s.name, service))
          .map((s) => ({
            team: team.slug,
            name: team.name,
            status: s.status,
            ...(s.source ? { source: s.source } : {}),
          }))
      );
      return { service, owners };
    },
  };
};
