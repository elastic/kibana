/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OBSERVABILITY_NIGHTSHIFT_FALLBACK_TEAM } from '@kbn/management-settings-ids';
import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import { getUserDisplayName } from '@kbn/user-profile-components/server';
import {
  MAX_TEAMS,
  TEAM_FIELDS,
  isAccepted,
  splitServices,
  teamSlug,
  type OwnedService,
  type OwnershipPurgeCounts,
  type OwnershipStatus,
  type ServiceOwners,
  type ServiceRecord,
  type Team,
  type WeaveCounts,
  normalizeEvidenceSource,
} from '../../common/ownership';
import type { LearnedIn } from '../../common/learned_in';
import type { NightshiftOwnershipAttributes } from '../saved_objects/ownership_saved_object';
import { invalidateWikiLinks } from './wiki_links';
import {
  applyAgentWeaveProposals,
  collectAgentWeaveCandidates,
  type AgentWeaveCandidate,
  type AgentWeaveProposal,
} from '../weave/agent_weave';
import {
  EMPTY_WEAVE_COUNTS,
  acceptSameAsState,
  dismissSameAsState,
  mergeServiceInto,
  mergeTeamInto,
  weaveState,
  type SameAsKind,
  type SameAsResult,
  type WeaveOptions,
} from '../weave/weave';
import { observe, observeOwner, type ObservationInput, type ObservationResult } from './observe';
import {
  OwnershipNotFoundError,
  OwnershipValidationError,
  acceptFieldSuggestion,
  acceptServiceOwner,
  acceptStandaloneService,
  acceptTeam,
  allServiceNames,
  deleteTeamRecord,
  dismissFieldSuggestion,
  dismissServiceOwner,
  dismissStandaloneService,
  dismissTeam,
  entriesOf,
  findStandalone,
  findTeam,
  matchTeam,
  newContext,
  addObservation,
  normalizeState,
  patchService as patchServiceRecord,
  createService as createServiceRecord,
  removeService as removeServiceRecord,
  sameService,
  setServiceOwner as setServiceOwnerRecord,
  snapshotRecords,
  stampLearnedIn,
  toServiceRecord,
  upsertTeam as upsertTeamRecord,
  type OwnershipState,
  type ServiceInput,
  type TeamInput,
  type WriteContext,
} from './ownership_state';
import {
  isOwnershipConflictError,
  type OwnershipStore,
  type OwnershipStoredDoc,
} from './ownership_store';

export { OwnershipNotFoundError, OwnershipValidationError };

/** What a source or agent write can say about itself. */
export interface ObservationOptions {
  /**
   * The Nightshift work making the write (investigation, scan or chat). Observations and
   * suggestions carry it, and every team or service the write created or changed is marked with
   * it (created or updated). Omit it for a person or a script.
   */
  learnedIn?: LearnedIn;
}
export type { ServiceInput, TeamInput };

export interface OwnershipClientDeps {
  /** Still used for the fallback-team UI setting; ownership records themselves live in ES. */
  savedObjects?: CoreStart['savedObjects'];
  spaces?: SpacesPluginStart;
  security?: CoreStart['security'];
  uiSettings?: CoreStart['uiSettings'];
}

/** Evidence text keeps its https links; a plain http one is dropped, as it is not safe to open. */
const httpsOnly = (text: string | undefined): string | undefined =>
  text
    ?.replace(/\bhttp:\/\/[^\s)]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim() || undefined;

export interface TeamImport extends TeamInput {
  name: string;
  services?: string[];
  /** What the source read and where, kept with each value it reports (text with its link). */
  evidence?: string;
  /** A short line saying what was seen (under 120 characters); derived from evidence when omitted. */
  summary?: string;
  /** Sandbox connector that produced this import. */
  connector_id?: string;
  connector_name?: string;
  /** A link to the evidence; the first https link in `evidence` when omitted. */
  url?: string;
  /**
   * What the source read about each service it names, by service name: the page of that service
   * and the text read. Its owner observation then links to the service, not to the team.
   */
  service_links?: Record<string, { url: string; evidence?: string }>;
}

export interface OwnershipClient {
  listTeams(request: KibanaRequest): Promise<Team[]>;
  getTeam(request: KibanaRequest, slug: string): Promise<Team>;
  /** Creates the team (from `name`) or updates the given fields. A write by a person is accepted. */
  upsertTeam(request: KibanaRequest, slug: string | undefined, input: TeamInput): Promise<Team>;
  deleteTeam(request: KibanaRequest, slug: string): Promise<void>;
  acceptTeam(
    request: KibanaRequest,
    slug: string,
    options?: { suggestionId?: string }
  ): Promise<Team>;
  dismissTeam(
    request: KibanaRequest,
    slug: string,
    options?: { suggestionId?: string }
  ): Promise<Team>;
  /**
   * Makes `team` an owner of `service`. An accepted owner replaces other owners of the service; a
   * suggestion is added next to them.
   */
  setServiceOwner(
    request: KibanaRequest,
    service: string,
    team: string,
    options?: { status?: OwnershipStatus; source?: string }
  ): Promise<Team>;
  confirmService(request: KibanaRequest, team: string, service: string): Promise<Team>;
  removeService(request: KibanaRequest, team: string, service: string): Promise<Team>;
  ownersOf(request: KibanaRequest, service: string): Promise<ServiceOwners>;
  /**
   * Adds teams and the services they own in one write, for seeding from another tool or a file.
   * Each is an observation from `source`: it creates suggestions, and nothing a person accepted is
   * changed.
   */
  importTeams(
    request: KibanaRequest,
    teams: TeamImport[],
    options?: ObservationOptions
  ): Promise<{ teams: number; services: number }>;

  listServices(
    request: KibanaRequest,
    filter?: { status?: OwnershipStatus; team?: string }
  ): Promise<ServiceRecord[]>;
  getService(request: KibanaRequest, id: string): Promise<ServiceRecord>;
  createService(request: KibanaRequest, input: ServiceInput): Promise<ServiceRecord>;
  patchService(request: KibanaRequest, id: string, input: ServiceInput): Promise<ServiceRecord>;
  acceptService(
    request: KibanaRequest,
    id: string,
    options?: { team?: string; suggestionId?: string }
  ): Promise<ServiceRecord>;
  dismissService(
    request: KibanaRequest,
    id: string,
    options?: { team?: string; suggestionId?: string }
  ): Promise<ServiceRecord>;

  /** What a source or agent saw: a suggestion or an observation, never an accepted change. */
  observe(
    request: KibanaRequest,
    input: ObservationInput,
    options?: ObservationOptions
  ): Promise<ObservationResult>;
  /**
   * Many observations in one write, for a scan that sees hundreds of services. One that cannot be
   * applied (a name that is not valid) is reported as ignored and the others still land.
   */
  observeMany(
    request: KibanaRequest,
    inputs: ObservationInput[],
    options?: ObservationOptions
  ): Promise<ObservationResult[]>;

  /**
   * Links the same team or service found by different sources, in one write: exact matches become
   * one record, likely ones "Same as?" suggestions, and gaps are suggested from linked records.
   * Running it again changes nothing. See server/weave/weave.ts.
   */
  weave(
    request: KibanaRequest,
    options?: WeaveOptions & { learnedIn?: LearnedIn }
  ): Promise<WeaveCounts>;
  /**
   * Leftover cross-source pairs for the agent-assisted weave pass (after deterministic exact
   * linking). Empty when nothing remains to propose.
   */
  listAgentWeaveCandidates(request: KibanaRequest): Promise<AgentWeaveCandidate[]>;
  /** Applies agent weave proposals as Same as? / allowed merges in one write. */
  applyAgentWeave(
    request: KibanaRequest,
    proposals: AgentWeaveProposal[],
    options?: { learnedIn?: LearnedIn }
  ): Promise<WeaveCounts>;
  /** Links `fromId` into `intoId` as a person's decision; an accepted `fromId` is refused. */
  mergeRecords(
    request: KibanaRequest,
    kind: SameAsKind,
    intoId: string,
    fromId: string
  ): Promise<SameAsResult>;
  /** Accepts a "Same as?": the two become one, the accepted one kept; who and when are kept. */
  acceptSameAs(
    request: KibanaRequest,
    kind: SameAsKind,
    id: string,
    otherId: string
  ): Promise<SameAsResult>;
  /** "Not the same": the pair is never suggested again. */
  dismissSameAs(
    request: KibanaRequest,
    kind: SameAsKind,
    id: string,
    otherId: string
  ): Promise<void>;

  /**
   * The space's fallback team (a slug): it takes an investigation whose alerted service has no
   * confirmed owner. Undefined when none is set or the setting cannot be read.
   */
  getFallbackTeam(request: KibanaRequest): Promise<string | undefined>;
  /** Who is calling, as a write records it: a person's name or an API key's name. */
  whoAmI(request: KibanaRequest): string;
  /** How many teams and distinct services a purge would delete in this space. */
  countAll(request: KibanaRequest): Promise<OwnershipPurgeCounts>;
  /**
   * Deletes every team and service record of this space (with their suggestions, evidence and
   * who accepted what). Nothing stored is a success with zero counts.
   */
  purge(request: KibanaRequest): Promise<OwnershipPurgeCounts>;
}

/** How long a read of the records is reused. Every list and page asks for them again and again. */
const STATE_CACHE_MS = 10 * 1000;

export const createOwnershipClient = ({
  getDeps,
  getStore,
  stateCacheMs = STATE_CACHE_MS,
}: {
  getDeps: () => OwnershipClientDeps;
  /** Lazy so the plugin can create the client in setup before Elasticsearch is ready. */
  getStore: () => OwnershipStore;
  stateCacheMs?: number;
}): OwnershipClient => {
  const getSpaceId = (request: KibanaRequest): string =>
    getDeps().spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID;

  const read = async (request: KibanaRequest): Promise<OwnershipStoredDoc | undefined> =>
    getStore().read(getSpaceId(request));

  /**
   * What is stored, upgraded on read. Nothing is written by reading. Kept a few seconds per space
   * (readers do not change it), shared by calls that arrive together, and dropped by any write
   * made here. A write on another node shows after the few seconds.
   */
  const states = new Map<
    string,
    { at: number; state?: OwnershipState; pending?: Promise<OwnershipState> }
  >();
  const readState = async (request: KibanaRequest): Promise<OwnershipState> => {
    if (stateCacheMs <= 0) {
      return normalizeState((await read(request))?.attributes ?? {});
    }
    const spaceId = getSpaceId(request);
    const have = states.get(spaceId);
    if (have?.state && Date.now() - have.at < stateCacheMs) {
      return have.state;
    }
    if (have?.pending) {
      return have.pending;
    }
    const pending = read(request).then((found) => normalizeState(found?.attributes ?? {}));
    const entry = { at: 0, pending } as NonNullable<ReturnType<typeof states.get>>;
    states.set(spaceId, entry);
    try {
      const state = await pending;
      // A write while this read was out leaves the entry removed: do not bring old data back.
      if (states.get(spaceId) === entry) {
        entry.state = state;
        entry.at = Date.now();
        entry.pending = undefined;
      }
      return state;
    } catch (error) {
      if (states.get(spaceId) === entry) {
        states.delete(spaceId);
      }
      throw error;
    }
  };
  const forget = (request: KibanaRequest) => {
    const spaceId = getSpaceId(request);
    states.delete(spaceId);
    invalidateWikiLinks(spaceId);
  };

  const countOf = (state: OwnershipState): OwnershipPurgeCounts => ({
    teams: state.teams.length,
    services: allServiceNames(state).length,
  });

  /** Who is writing: a person by name, or an API key by its name. */
  const writer = (request: KibanaRequest, source?: string) => {
    const user = getDeps().security?.authc.getCurrentUser(request);
    const viaKey = user?.authentication_type === 'api_key';
    return {
      by: user
        ? viaKey && user.api_key?.name
          ? user.api_key.name
          : getUserDisplayName(user)
        : 'unknown',
      via: viaKey ? ('api' as const) : ('ui' as const),
      ...(source ? { source } : {}),
    };
  };

  /** Read, change, write with the version read, retrying once if someone wrote in between. */
  const update = async <T>(
    request: KibanaRequest,
    mutate: (state: OwnershipState, ctx: WriteContext) => T,
    options: { source?: string; learnedIn?: LearnedIn } = {}
  ): Promise<T> => {
    const spaceId = getSpaceId(request);
    for (let attempt = 0; attempt < 2; attempt++) {
      const existing = await read(request);
      const state = normalizeState(structuredClone(existing?.attributes ?? {}));
      const unchanged = JSON.stringify(state);
      const ctx = newContext({
        ...writer(request, options.source),
        ...(options.learnedIn ? { learned_in: options.learnedIn } : {}),
      });
      const before = options.learnedIn ? snapshotRecords(state) : undefined;
      const result = mutate(state, ctx);
      if (before && options.learnedIn) {
        stampLearnedIn(state, before, options.learnedIn);
      }
      if (state.teams.length > MAX_TEAMS) {
        throw new OwnershipValidationError(`At most ${MAX_TEAMS} teams.`);
      }
      // Nothing changed (an observation that agrees): nothing to write.
      if (JSON.stringify(state) === unchanged) {
        return result;
      }
      forget(request);
      const attributes: NightshiftOwnershipAttributes = {
        teams: state.teams,
        ...(state.services.length > 0 ? { services: state.services } : {}),
      };
      const occ =
        existing?.seqNo != null && existing.primaryTerm != null
          ? { seqNo: existing.seqNo, primaryTerm: existing.primaryTerm }
          : undefined;
      try {
        await getStore().write(spaceId, attributes, occ);
        forget(request);
        return result;
      } catch (error) {
        if (attempt === 0 && isOwnershipConflictError(error)) {
          continue;
        }
        throw error;
      }
    }
    throw new Error('Could not save the ownership records.');
  };

  /** The owner entry a suggestion id points at. */
  const locateSuggestion = (state: OwnershipState, suggestionId: string) => {
    for (const t of state.teams) {
      if (t.suggestions?.some((s) => s.id === suggestionId)) {
        return { team: t };
      }
      const owned = t.services.find((s) => s.suggestions?.some((x) => x.id === suggestionId));
      if (owned) {
        return { team: t, service: owned };
      }
    }
    const standalone = state.services.find((s) =>
      s.suggestions?.some((x) => x.id === suggestionId)
    );
    if (standalone) {
      return { service: standalone };
    }
    throw new OwnershipNotFoundError(`No suggestion "${suggestionId}".`);
  };

  const serviceOrThrow = (state: OwnershipState, id: string) => {
    const [name] = splitServices(id);
    const record = name ? toServiceRecord(state, name) : undefined;
    if (!record) {
      throw new OwnershipNotFoundError(`No service "${id}".`);
    }
    return record;
  };

  return {
    listTeams: async (request) =>
      [...(await readState(request)).teams].sort((a, b) => a.name.localeCompare(b.name)),

    getTeam: async (request, slug) => findTeam(await readState(request), slug),

    upsertTeam: async (request, slug, input) =>
      update(request, (state, ctx) => upsertTeamRecord(state, ctx, slug, input)),

    deleteTeam: async (request, slug) => {
      await update(request, (state) => deleteTeamRecord(state, slug));
    },

    acceptTeam: async (request, slug, options = {}) =>
      update(request, (state, ctx) => {
        if (options.suggestionId) {
          const found = findTeam(state, slug);
          acceptFieldSuggestion(state, ctx, { team: found }, options.suggestionId);
          return found;
        }
        return acceptTeam(state, ctx, slug);
      }),

    dismissTeam: async (request, slug, options = {}) =>
      update(request, (state, ctx) => {
        const found = findTeam(state, slug);
        if (options.suggestionId) {
          dismissFieldSuggestion(ctx, found, options.suggestionId);
          return found;
        }
        return dismissTeam(state, ctx, slug);
      }),

    setServiceOwner: async (request, service, slug, options = {}) =>
      update(request, (state, ctx) => setServiceOwnerRecord(state, ctx, service, slug, options)),

    confirmService: async (request, slug, service) =>
      update(request, (state, ctx) => acceptServiceOwner(state, ctx, slug, service)),

    removeService: async (request, slug, service) =>
      update(request, (state, ctx) => removeServiceRecord(state, ctx, slug, service)),

    importTeams: async (request, incoming, options = {}) => {
      let addedTeams = 0;
      let addedServices = 0;
      await update(
        request,
        (state, ctx) => {
          addedTeams = 0;
          addedServices = 0;
          for (const input of incoming) {
            const slug = teamSlug(input.name);
            if (!slug) {
              continue;
            }
            const source = input.source ?? 'import';
            // An import's source is the system it reads, so it is also where the evidence came from.
            const evidenceSource = normalizeEvidenceSource(source);
            const url = input.url ?? /https:\/\/[^\s)]+/i.exec(input.evidence ?? '')?.[0];
            const connector = {
              ...(url ? { url } : {}),
              ...(input.connector_id ? { connector_id: input.connector_id } : {}),
              ...(input.connector_name ? { connector_name: input.connector_name } : {}),
            };
            const known = matchTeam(state, input.name);
            let team = known;
            if (!team) {
              // A new team is a suggestion from this source, whatever status the caller sent.
              team = upsertTeamRecord(state, ctx, undefined, {
                name: input.name,
                status: 'suggested',
                source: input.source,
                aliases: input.aliases,
                reached_via: input.reached_via,
              });
              addedTeams += 1;
            } else {
              // A team that is already there keeps its status and services; it only learns the
              // other names it goes by (e.g. "Rootly: Opex Team").
              observe(state, ctx, { entity: 'team', name: team.name, source });
              const merged = [...new Set([...team.aliases, ...(input.aliases ?? [])])];
              if (merged.length > team.aliases.length) {
                upsertTeamRecord(state, ctx, team.slug, { aliases: merged, source: input.source });
                team.history[0].change = `added names from ${input.source ?? 'an import'}`;
              }
            }
            // The name as this source knows it, with when and where: it is what the team's Evidence
            // tab shows as "Known as X in <source>" with a link. The same name again only refreshes
            // the time, and it is never a suggestion, even when it differs from the team's own name.
            addObservation(team, ctx, 'name', {
              value: input.name.trim(),
              source,
              evidence: httpsOnly(input.evidence),
              evidence_source: evidenceSource,
              ...connector,
            });
            // Each contact field the source knows is an observation, through the same code as the
            // observe route: the same value refreshes it, a different one becomes a suggestion.
            for (const field of TEAM_FIELDS) {
              const value = input[field]?.trim();
              if (value) {
                observe(state, ctx, {
                  entity: 'team',
                  name: team.name,
                  field,
                  value,
                  source,
                  evidence: input.evidence,
                  evidence_source: evidenceSource,
                  ...connector,
                });
              }
            }
            // A short why for the suggestion flyout: callers may send one, else the evidence text
            // without its URL (so "Open in PagerDuty" stays the link, not the reason).
            const summary =
              input.summary?.trim().slice(0, 120) ||
              httpsOnly(input.evidence)
                ?.replace(/\bhttps?:\/\/[^\s)]+/gi, '')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 120) ||
              undefined;
            for (const name of splitServices(input.services)) {
              // The service's own page when the source gave one, else the team's.
              const own = input.service_links?.[name];
              const result = observeOwner(
                state,
                ctx,
                name,
                input.name,
                source,
                own?.evidence ?? input.evidence,
                {
                  evidence_source: evidenceSource,
                  ...connector,
                  ...(own?.url ? { url: own.url } : {}),
                  ...(summary ? { summary } : {}),
                }
              );
              if (result.linked) {
                addedServices += 1;
              }
            }
          }
          return undefined;
        },
        options
      );
      return { teams: addedTeams, services: addedServices };
    },

    ownersOf: async (request, service) => {
      const state = await readState(request);
      const wanted = splitServices(service);
      const owners = state.teams.flatMap((t) =>
        t.services
          .filter((s) => wanted.some((name) => sameService(s.name, name)))
          .map((s) => ({
            team: t.slug,
            name: t.name,
            status: s.status,
            ...(s.source ? { source: s.source } : {}),
          }))
      );
      return { service, owners };
    },

    listServices: async (request, filter = {}) => {
      const state = await readState(request);
      return allServiceNames(state)
        .map((name) => toServiceRecord(state, name)!)
        .filter((record) => {
          const status = record.owner?.status ?? record.status;
          return (
            (!filter.status ||
              (filter.status === 'accepted' ? isAccepted(status) : status === filter.status)) &&
            (!filter.team || record.owner?.team === filter.team)
          );
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    getService: async (request, id) => serviceOrThrow(await readState(request), id),

    createService: async (request, input) =>
      update(request, (state, ctx) => createServiceRecord(state, ctx, input)),

    patchService: async (request, id, input) =>
      update(request, (state, ctx) => patchServiceRecord(state, ctx, id, input)),

    acceptService: async (request, id, options = {}) =>
      update(request, (state, ctx) => {
        const [name] = splitServices(id);
        serviceOrThrow(state, id);
        if (options.suggestionId) {
          const target = locateSuggestion(state, options.suggestionId);
          acceptFieldSuggestion(
            state,
            ctx,
            target as { team?: Team; service: OwnedService },
            options.suggestionId
          );
        } else if (options.team) {
          acceptServiceOwner(state, ctx, options.team, name);
        } else {
          const pending = entriesOf(state, name).filter(
            ({ owned }) => owned.status === 'suggested'
          );
          if (pending.length === 1) {
            acceptServiceOwner(state, ctx, pending[0].team.slug, name);
          } else if (pending.length > 1) {
            throw new OwnershipValidationError(`Say which team to accept for ${name}.`);
          } else if (
            ['suggested', 'dismissed'].includes(findStandalone(state, name)?.status ?? '')
          ) {
            // A rejected service can be taken back by confirming it.
            acceptStandaloneService(state, ctx, name);
          } else {
            throw new OwnershipValidationError(`${name} has nothing to accept.`);
          }
        }
        return toServiceRecord(state, name)!;
      }),

    dismissService: async (request, id, options = {}) =>
      update(request, (state, ctx) => {
        const [name] = splitServices(id);
        serviceOrThrow(state, id);
        if (options.suggestionId) {
          const target = locateSuggestion(state, options.suggestionId);
          dismissFieldSuggestion(ctx, target.service ?? target.team!, options.suggestionId);
        } else if (options.team) {
          dismissServiceOwner(state, ctx, options.team, name);
        } else if (findStandalone(state, name)) {
          // No team named: the person rejects the service itself, not one owner link.
          dismissStandaloneService(state, ctx, name);
        } else {
          const pending = entriesOf(state, name).filter(
            ({ owned }) => owned.status === 'suggested'
          );
          if (pending.length === 1) {
            dismissServiceOwner(state, ctx, pending[0].team.slug, name);
          } else if (pending.length > 1) {
            throw new OwnershipValidationError(`Say which team to dismiss for ${name}.`);
          } else if (findStandalone(state, name)) {
            dismissStandaloneService(state, ctx, name);
          } else {
            throw new OwnershipValidationError(`${name} has nothing to dismiss.`);
          }
        }
        return toServiceRecord(state, name)!;
      }),

    whoAmI: (request) => writer(request).by,

    // Read fresh (not from the cache): the dialog's numbers must match what the purge removes.
    countAll: async (request) => countOf(normalizeState((await read(request))?.attributes ?? {})),

    purge: async (request) => {
      const existing = await read(request);
      const counts = countOf(normalizeState(existing?.attributes ?? {}));
      forget(request);
      if (!existing) {
        return counts;
      }
      // Missing is success: deleted by someone else between the read and the delete.
      await getStore().delete(getSpaceId(request));
      forget(request);
      return counts;
    },

    getFallbackTeam: async (request) => {
      const { savedObjects, uiSettings } = getDeps();
      if (!savedObjects || !uiSettings) {
        return undefined;
      }
      try {
        const value = await uiSettings
          .asScopedToClient(savedObjects.getScopedClient(request))
          .get<string>(OBSERVABILITY_NIGHTSHIFT_FALLBACK_TEAM);
        return typeof value === 'string' && value.trim() ? value.trim() : undefined;
      } catch {
        return undefined;
      }
    },

    observe: async (request, input, options = {}) =>
      update(request, (state, ctx) => observe(state, ctx, input), options),

    weave: async (request, { learnedIn, ...options } = {}) =>
      update(request, (state, ctx) => weaveState(state, ctx, options), { learnedIn }),

    listAgentWeaveCandidates: async (request) =>
      collectAgentWeaveCandidates(await readState(request)),

    applyAgentWeave: async (request, proposals, { learnedIn } = {}) =>
      update(request, (state, ctx) => applyAgentWeaveProposals(state, ctx, proposals), {
        learnedIn,
      }),

    mergeRecords: async (request, kind, intoId, fromId) =>
      update(request, (state, ctx) => {
        const linker = { by: ctx.by, via: ctx.via };
        const reason = 'A person linked them';
        if (kind === 'teams') {
          const into = findTeam(state, intoId);
          const from = findTeam(state, fromId);
          if (isAccepted(from.status) && !isAccepted(into.status)) {
            throw new OwnershipValidationError(
              `${from.name} is accepted: link ${into.name} into it instead.`
            );
          }
          mergeTeamInto(
            state,
            ctx,
            into.slug,
            from.slug,
            reason,
            { ...EMPTY_WEAVE_COUNTS },
            linker
          );
          return {
            kept: into.slug,
            kept_name: into.name,
            linked: from.slug,
            linked_name: from.name,
          };
        }
        const [into] = splitServices(intoId);
        const [from] = splitServices(fromId);
        const accepted = (record: ServiceRecord) =>
          isAccepted(record.owner?.status ?? record.status);
        const intoRecord = serviceOrThrow(state, into ?? intoId);
        const fromRecord = serviceOrThrow(state, from ?? fromId);
        if (accepted(fromRecord) && !accepted(intoRecord)) {
          throw new OwnershipValidationError(`${from} is accepted: link ${into} into it instead.`);
        }
        mergeServiceInto(state, ctx, into, from, reason, { ...EMPTY_WEAVE_COUNTS }, linker);
        return { kept: into, kept_name: into, linked: from, linked_name: from };
      }),

    acceptSameAs: async (request, kind, id, otherId) =>
      update(request, (state, ctx) => acceptSameAsState(state, ctx, kind, id, otherId)),

    dismissSameAs: async (request, kind, id, otherId) =>
      update(request, (state, ctx) => dismissSameAsState(state, ctx, kind, id, otherId)),

    observeMany: async (request, inputs, options = {}) =>
      update(
        request,
        (state, ctx) =>
          inputs.map((input): ObservationResult => {
            try {
              return observe(state, ctx, input);
            } catch (error) {
              if (error instanceof OwnershipValidationError) {
                return { status: 'ignored' };
              }
              throw error;
            }
          }),
        options
      ),
  };
};
