/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';

/**
 * What the investigation UI needs from whoever owns teams. Nightshift registers it; without a
 * provider the UI shows team ids and cannot change a team. Plain async functions, not hooks:
 * the investigation flyout renders outside the registering app's React tree.
 */
export interface TeamSummary {
  slug: string;
  name: string;
  /** Whether the team record is accepted; absent reads as accepted. */
  status?: 'suggested' | 'confirmed';
  /** The services the team owns, in lowercase. */
  services?: string[];
  /** Each owned service with how sure the records are, for showing why a team is suggested. */
  owned?: Array<{ name: string; status: 'suggested' | 'confirmed'; source?: string }>;
  /** Where the team itself came from, e.g. "PagerDuty". */
  source?: string;
  /** What other tools call the team. */
  aliases?: string[];
}

/**
 * A value a source reported for a team or service that differs from the accepted one, waiting for
 * a person: a field (Slack channel, email) or an owner move. Answering is one of two calls.
 */
export interface OwnershipSuggestion {
  key: string;
  /** What it is about, such as "Checkout" or "payments-api". */
  subject: string;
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

export interface TeamProvider {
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

/** Teams from the provider; empty without one. Works without any React provider around it. */
export const useTeamList = () => {
  const [teams, setTeams] = useState<TeamSummary[]>([]);
  const [isLoading, setIsLoading] = useState(provider !== undefined);
  useEffect(() => {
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
  }, []);
  return { teams, isLoading };
};

/** A team's display name, or its id until the list is known. */
export const useTeamName = (slug: string | undefined): string | undefined => {
  const { teams } = useTeamList();
  return slug ? (teams.find((team) => team.slug === slug)?.name ?? slug) : undefined;
};
