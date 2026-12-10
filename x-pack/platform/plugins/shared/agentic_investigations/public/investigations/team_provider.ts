/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import type { InvestigationRoutingView } from '../../common';

/**
 * What the investigation UI needs from whoever owns teams. Nightshift registers it; without a
 * provider the UI shows team ids and cannot change a team. Plain async functions, not hooks:
 * the investigation flyout renders outside the registering app's React tree.
 */
export interface TeamSummary {
  slug: string;
  name: string;
  /** The services the team owns, in lowercase. */
  services?: string[];
  /**
   * Services this team is linked to where nobody has confirmed the link. Lowercase. The record's
   * own state stays on `status`; this is only the owner connection.
   */
  unconfirmedServices?: string[];
  /** Accepted (active) or only suggested; pickers list them in two sections. */
  status?: 'accepted' | 'suggested';
}

/** A service a person can pick, with how well it is known: confirmed, seen in data, or suggested. */
export interface ServiceSummary {
  /** The name as stored, in lowercase. */
  name: string;
  state: 'confirmed' | 'known' | 'suggested';
}

/**
 * A value a source reported for a team or service that differs from the accepted one, waiting for
 * a person: a field (Slack channel, email) or an owner move. Answering is one of two calls.
 */
export interface OwnershipSuggestion {
  key: string;
  /** What it is about, such as "Checkout" or "payments-api". */
  subject: string;
  /** Whether the subject is a team or a service, when known. */
  subjectKind?: 'team' | 'service';
  /** The field, such as "Slack" or "Owner". */
  field: string;
  /** The accepted value; absent when none is set. */
  current?: string;
  suggested: string;
  /** Where it was seen. */
  source?: string;
  /** What the source showed, in its own words or as a link. */
  evidence?: string;
  /** "Accept". */
  accept: () => Promise<void>;
  /** "Keep current". */
  keepCurrent: () => Promise<void>;
}

/** A team (by slug) or a service (by name) an investigation can open. */
export interface OwnershipObjectRef {
  kind: 'team' | 'service';
  id: string;
}

export interface TeamProvider {
  /**
   * Opens the team's or service's own flyout on top of the current page, without leaving it.
   * Without it, a chip falls back to `getTeamUrl` / `getServiceUrl`.
   */
  openObject?: (ref: OwnershipObjectRef) => void;
  /**
   * Confirms a suggested team (by slug) and tells the person, with a link to where to add more.
   * Pickers offer "Confirm" on suggested teams only when this is set.
   */
  confirmTeam?: (slug: string, name?: string) => Promise<void>;
  /** Like `confirmTeam`, for a suggested service (by name). */
  confirmService?: (service: string) => Promise<void>;
  /** Pending field and owner-move suggestions for these teams and services (ids as stored). */
  listOwnershipSuggestions?: (scope: {
    teams: string[];
    services: string[];
  }) => Promise<OwnershipSuggestion[]>;
  /** The teams a person can pick, with their display names. */
  listTeams: () => Promise<TeamSummary[]>;
  /** "Always": make `team` the confirmed owner of `service`, then apply it to its investigations. */
  setServiceOwner: (service: string, team: string) => Promise<void>;
  /** Sets teams from the ownership records again, for the investigations of these services. */
  applyOwnership: (services?: string[]) => Promise<void>;
  /**
   * Who the investigation goes to and why, with what the ownership records say about its
   * alerted-on service now. Without it, the header shows the teams as plain chips.
   */
  getRouting?: (conversationId: string) => Promise<InvestigationRoutingView>;
  /**
   * A person makes `team` responsible for the investigation. With `confirmLink`, they also confirm
   * that it owns `service` (which never re-routes other investigations).
   */
  setResponsible?: (
    conversationId: string,
    choice: { team: string; service?: string; confirmLink?: boolean }
  ) => Promise<void>;
  /**
   * A person adds or removes teams the investigation affects: told for their information, never
   * routed to. A removed team is not added back by the findings.
   */
  setAffected?: (
    conversationId: string,
    change: { add?: string[]; remove?: string[] }
  ) => Promise<void>;
  /** Rejects a suggested owner ("not theirs"): the link is dismissed and not suggested again. */
  rejectOwner?: (service: string, team: string) => Promise<void>;
  /** Accepts or declines the hand-off to the team that owns the cause. */
  decideHandover?: (conversationId: string, accept: boolean) => Promise<void>;
  /** The services a person can pick for an investigation, with how well each is known. */
  listServices?: () => Promise<ServiceSummary[]>;
  /**
   * A person sets the causal services (which need the fix) and the impacted ones. Neither
   * re-routes the investigation or changes its teams; a causal service owned by another team
   * offers the hand-off, for a person to accept.
   */
  setServices?: (
    conversationId: string,
    services: { causal: string[]; impacted: string[] }
  ) => Promise<void>;
  /** Records a service that is not known yet; `suggested` records it as only suggested. */
  addService?: (service: string, options?: { suggested?: boolean }) => Promise<void>;
  /** Opens the agent with a drafted message, for a person to send. */
  askAgent?: (message: string) => void;
  /** Where a service's wiki entry is. */
  getServiceUrl?: (service: string) => string;
  /** Where a team's wiki entry is. */
  getTeamUrl?: (team: string) => string;
}

let provider: TeamProvider | undefined;

export const registerTeamProvider = (next: TeamProvider): void => {
  provider = next;
};

export const getTeamProvider = (): TeamProvider | undefined => provider;

const CACHE_MS = 30_000;
let cache: { at: number; promise: Promise<TeamSummary[]> } | undefined;

/** The provider's teams, fetched at most once every 30 seconds however many components ask. */
const loadTeams = (): Promise<TeamSummary[]> => {
  if (!provider) {
    return Promise.resolve([]);
  }
  if (!cache || Date.now() - cache.at > CACHE_MS) {
    const promise = provider.listTeams().catch(() => []);
    cache = { at: Date.now(), promise };
  }
  return cache.promise;
};

/** Makes the next read fetch again, after a change that may rename or add a team. */
export const refreshTeams = (): void => {
  cache = undefined;
};

/**
 * Teams from the provider; empty without one. Works without any React provider around it. With
 * `enabled: false` nothing is requested until it turns true, such as when a picker opens.
 */
export const useTeamList = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const [teams, setTeams] = useState<TeamSummary[]>([]);
  const [isLoading, setIsLoading] = useState(provider !== undefined);
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let isActive = true;
    void loadTeams().then((loaded) => {
      if (isActive) {
        setTeams(loaded);
        setIsLoading(false);
      }
    });
    return () => {
      isActive = false;
    };
  }, [enabled]);
  return { teams, isLoading };
};

let serviceCache: { at: number; promise: Promise<ServiceSummary[]> } | undefined;

const loadServices = (): Promise<ServiceSummary[]> => {
  if (!provider?.listServices) {
    return Promise.resolve([]);
  }
  if (!serviceCache || Date.now() - serviceCache.at > CACHE_MS) {
    serviceCache = { at: Date.now(), promise: provider.listServices().catch(() => []) };
  }
  return serviceCache.promise;
};

/** Makes the next read of the services fetch again, after one is added. */
export const refreshServices = (): void => {
  serviceCache = undefined;
};

/** Services from the provider, like `useTeamList`; empty without one or while not `enabled`. */
export const useServiceList = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const [services, setServices] = useState<ServiceSummary[]>([]);
  const [isLoading, setIsLoading] = useState(provider?.listServices !== undefined);
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let isActive = true;
    void loadServices().then((loaded) => {
      if (isActive) {
        setServices(loaded);
        setIsLoading(false);
      }
    });
    return () => {
      isActive = false;
    };
  }, [enabled]);
  return { services, isLoading };
};

/** A team's display name, or its id until the list is known. */
export const useTeamName = (slug: string | undefined): string | undefined => {
  const { teams } = useTeamList();
  return slug ? (teams.find((team) => team.slug === slug)?.name ?? slug) : undefined;
};
