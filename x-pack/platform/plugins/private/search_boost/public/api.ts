/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart, IHttpFetchError } from '@kbn/core/public';
import { useQuery } from '@kbn/react-query';
import {
  BOOST_LIMITS_API_PATH,
  PROFILE_FIELD_ACCESS_API_PATH,
  PROFILES_API_PATH,
  RULES_API_PATH,
  SIMULATE_API_PATH,
  TARGETS_API_PATH,
} from '../common/constants';
import {
  getDefaultRuleProfileApiPath,
  getProfileApiPath,
  getProfileDeletedRulesApiPath,
  getRuleApiPath,
  getRuleFallbacksApiPath,
} from '../common/api_paths';
import type {
  BoostLimitsByType,
  BoostProfile,
  BoostProfileInput,
  BoostRuleInput,
  BoostRuleListItem,
  DeleteProfileRequestBody,
  GetBoostLimitsResponse,
  GetBoostProfilesResponse,
  GetBoostRulesResponse,
  GetBoostTargetsResponse,
  GetProfileDeletedRulesResponse,
  GetProfileFieldAccessResponse,
  GetRuleFallbacksResponse,
  SimulateBoostRequest,
  SimulateBoostResponse,
} from '../common/types';
import type { ProfileFieldAccess } from '../common/profile_restrictions';

export type BoostFetchError = IHttpFetchError<{ message: string }>;

export interface BoostLists {
  profiles: BoostProfile[];
  rules: BoostRuleListItem[];
}

const SIMULATIONS_KEY = ['searchBoost', 'simulation'] as const;

export type BoostTargets = GetBoostTargetsResponse['targets'];

export const BOOST_QUERY_KEYS = {
  all: ['searchBoost'],
  lists: ['searchBoost', 'lists'],
  targets: ['searchBoost', 'targets'],
  limits: ['searchBoost', 'limits'],
  fieldAccess: ['searchBoost', 'fieldAccess'],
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

// What a modal or flyout shows loads again each time it opens.
const LOAD_ON_OPEN_QUERY_OPTIONS = {
  retry: false,
  refetchOnWindowFocus: false,
  cacheTime: 0,
} as const;

/** Which profile fields the project makes public, read-only or private. */
export const useProfileFieldAccess = (http: HttpStart) =>
  useQuery<ProfileFieldAccess, BoostFetchError>({
    queryKey: BOOST_QUERY_KEYS.fieldAccess,
    queryFn: async ({ signal }) =>
      (await http.get<GetProfileFieldAccessResponse>(PROFILE_FIELD_ACCESS_API_PATH, { signal }))
        .fieldAccess,
    // Operator settings that rarely change, read again on the next page load.
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });

/** Every index and data stream a rule can target, per type. */
export const useBoostTargets = (http: HttpStart) =>
  useQuery<BoostTargets, BoostFetchError>({
    ...LOAD_ON_OPEN_QUERY_OPTIONS,
    queryKey: BOOST_QUERY_KEYS.targets,
    queryFn: async ({ signal }) =>
      (await http.get<GetBoostTargetsResponse>(TARGETS_API_PATH, { signal })).targets,
  });

/** The boost limits Elasticsearch enforces on each type of profile. */
export const useBoostLimits = (http: HttpStart) =>
  useQuery<BoostLimitsByType, BoostFetchError>({
    ...LOAD_ON_OPEN_QUERY_OPTIONS,
    queryKey: BOOST_QUERY_KEYS.limits,
    queryFn: async ({ signal }) =>
      (await http.get<GetBoostLimitsResponse>(BOOST_LIMITS_API_PATH, { signal })).limits,
  });

/** The indices and data streams the rule applies to, with what each falls back to without it. */
export const useRuleFallbacks = (http: HttpStart, ruleName: string) =>
  useQuery<GetRuleFallbacksResponse, BoostFetchError>({
    ...LOAD_ON_OPEN_QUERY_OPTIONS,
    queryKey: BOOST_QUERY_KEYS.ruleFallbacks(ruleName),
    queryFn: ({ signal }) => http.get(getRuleFallbacksApiPath(ruleName), { signal }),
  });

/** The custom rules that deleting the profile also deletes, with what their targets fall back to. */
export const useProfileDeletedRules = (http: HttpStart, profileName: string) =>
  useQuery<GetProfileDeletedRulesResponse, BoostFetchError>({
    ...LOAD_ON_OPEN_QUERY_OPTIONS,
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

export const useBoostSimulation = (
  http: HttpStart,
  request: SimulateBoostRequest | undefined,
  { keepPreviousData = false }: { keepPreviousData?: boolean } = {}
) =>
  useQuery<SimulateBoostResponse, BoostFetchError>({
    queryKey: BOOST_QUERY_KEYS.simulation(request),
    queryFn: ({ signal }) =>
      http.post<SimulateBoostResponse>(SIMULATE_API_PATH, {
        body: JSON.stringify(request),
        signal,
      }),
    enabled: request !== undefined,
    keepPreviousData,
    retry: false,
    refetchOnWindowFocus: false,
  });

/** Creates the profile, or edits the existing one of that name. */
export const saveProfile = async (
  http: HttpStart,
  { name, ...settings }: BoostProfileInput,
  isNew: boolean
): Promise<void> => {
  if (isNew) {
    await http.post(PROFILES_API_PATH, { body: JSON.stringify({ name, ...settings }) });
    return;
  }
  await http.put(getProfileApiPath(name), { body: JSON.stringify(settings) });
};

/** Creates the rule, or edits the existing one of that name. */
export const saveRule = async (
  http: HttpStart,
  { name, ...settings }: BoostRuleInput,
  isNew: boolean
): Promise<void> => {
  if (isNew) {
    await http.post(RULES_API_PATH, { body: JSON.stringify({ name, ...settings }) });
    return;
  }
  await http.put(getRuleApiPath(name), { body: JSON.stringify(settings) });
};

/** Changes the profile a default rule uses. */
export const saveDefaultRuleProfile = async (
  http: HttpStart,
  ruleName: string,
  profileName: string
): Promise<void> => {
  await http.put(getDefaultRuleProfileApiPath(ruleName), {
    body: JSON.stringify({ boost_profile: profileName }),
  });
};
