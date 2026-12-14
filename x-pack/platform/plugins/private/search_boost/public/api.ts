/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart, IHttpFetchError } from '@kbn/core/public';
import { useQuery } from '@kbn/react-query';
import { PROFILES_API_PATH, RULES_API_PATH, SIMULATE_API_PATH } from '../common/constants';
import {
  getProfileApiPath,
  getProfileDeletedRulesApiPath,
  getRuleApiPath,
  getRuleFallbacksApiPath,
} from '../common/api_paths';
import type {
  BoostProfile,
  BoostRuleListItem,
  DeleteProfileRequestBody,
  GetBoostProfilesResponse,
  GetBoostRulesResponse,
  GetProfileDeletedRulesResponse,
  GetRuleFallbacksResponse,
  SimulateBoostRequest,
  SimulateBoostResponse,
} from '../common/types';

type BoostFetchError = IHttpFetchError<{ message: string }>;

export interface BoostLists {
  profiles: BoostProfile[];
  rules: BoostRuleListItem[];
}

const SIMULATIONS_KEY = ['searchBoost', 'simulation'] as const;

export const BOOST_QUERY_KEYS = {
  lists: ['searchBoost', 'lists'],
  ruleFallbacks: (ruleName: string) => ['searchBoost', 'ruleFallbacks', ruleName],
  profileDeletedRules: (profileName: string) => ['searchBoost', 'profileDeletedRules', profileName],
  simulations: SIMULATIONS_KEY,
  simulation: (request?: SimulateBoostRequest) => [...SIMULATIONS_KEY, request],
} as const;

const fetchBoostLists = async (http: HttpStart, signal?: AbortSignal): Promise<BoostLists> => {
  const [{ profiles }, { rules }] = await Promise.all([
    http.get<GetBoostProfilesResponse>(PROFILES_API_PATH, { signal }),
    http.get<GetBoostRulesResponse>(RULES_API_PATH, { signal }),
  ]);
  return { profiles, rules };
};

export const useBoostLists = (http: HttpStart) =>
  useQuery<BoostLists, BoostFetchError>({
    queryKey: BOOST_QUERY_KEYS.lists,
    queryFn: ({ signal }) => fetchBoostLists(http, signal),
    retry: false,
    // Each load reads every index and data stream, so it doesn't repeat when the window regains focus.
    refetchOnWindowFocus: false,
  });

// What a deletion affects loads again each time its modal opens.
const DELETE_IMPACT_QUERY_OPTIONS = {
  retry: false,
  refetchOnWindowFocus: false,
  cacheTime: 0,
} as const;

/** The indices and data streams the rule applies to, with what each falls back to without it. */
export const useRuleFallbacks = (http: HttpStart, ruleName: string) =>
  useQuery<GetRuleFallbacksResponse, BoostFetchError>({
    ...DELETE_IMPACT_QUERY_OPTIONS,
    queryKey: BOOST_QUERY_KEYS.ruleFallbacks(ruleName),
    queryFn: ({ signal }) => http.get(getRuleFallbacksApiPath(ruleName), { signal }),
  });

/** The custom rules that deleting the profile also deletes, with what their targets fall back to. */
export const useProfileDeletedRules = (http: HttpStart, profileName: string) =>
  useQuery<GetProfileDeletedRulesResponse, BoostFetchError>({
    ...DELETE_IMPACT_QUERY_OPTIONS,
    queryKey: BOOST_QUERY_KEYS.profileDeletedRules(profileName),
    queryFn: ({ signal }) => http.get(getProfileDeletedRulesApiPath(profileName), { signal }),
  });

export const deleteRule = async (http: HttpStart, name: string): Promise<void> => {
  await http.delete(getRuleApiPath(name));
};

/** Also deletes the custom rules that use the profile, keeping the profile if any of them fails. */
export const deleteProfile = async (
  http: HttpStart,
  name: string,
  ruleNames: string[]
): Promise<void> => {
  const body: DeleteProfileRequestBody = { ruleNames };
  await http.delete(getProfileApiPath(name), { body: JSON.stringify(body) });
};

export const useBoostSimulation = (http: HttpStart, request: SimulateBoostRequest | undefined) =>
  useQuery<SimulateBoostResponse, BoostFetchError>({
    queryKey: BOOST_QUERY_KEYS.simulation(request),
    queryFn: ({ signal }) =>
      http.post<SimulateBoostResponse>(SIMULATE_API_PATH, {
        body: JSON.stringify(request),
        signal,
      }),
    enabled: request !== undefined,
    retry: false,
    refetchOnWindowFocus: false,
  });
