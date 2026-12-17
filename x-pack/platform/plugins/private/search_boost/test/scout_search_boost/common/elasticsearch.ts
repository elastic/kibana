/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { EsClient } from '@kbn/scout';
import type { BoostLimits } from '../../../common/profile_validation';
import {
  getBoostInputBounds,
  getHighestAcceptableMaxBoost,
} from '../../../common/profile_validation';
import { isDefaultRule } from '../../../common/rules';
import type {
  BoostLimitsByType,
  BoostProfile,
  BoostProfileInput,
  BoostProfileType,
  BoostRule,
} from '../../../common/types';
import type {
  ProfileFieldAccess,
  ProfileFieldPath,
  ProfileRestrictions,
} from '../../../common/profile_restrictions';
import { withPublicFields } from '../../../common/profile_restrictions';
import { getBoostLimits } from '../../../server/lib/boost_limits';
import {
  getProfileFieldAccess,
  getProfileRestrictions,
} from '../../../server/lib/profile_restrictions';

/** The boost limits of each type, read from the same settings as Kibana. */
export const getEsBoostLimits = (esClient: EsClient): Promise<BoostLimitsByType> =>
  getBoostLimits(esClient);

/** Which profile fields the project makes public, read-only or private, as Kibana reads them. */
export const getEsProfileFieldAccess = (esClient: EsClient): Promise<ProfileFieldAccess> =>
  getProfileFieldAccess(esClient);

/** The restrictions as Elasticsearch sets them, without the UI hiding pinned when prewarm is private. */
export const getEsProfileRestrictions = (esClient: EsClient): Promise<ProfileRestrictions> =>
  getProfileRestrictions(esClient);

/** Elasticsearch returns every field that isn't private, with its default when unset. */
export const isReturnedByEs = (restrictions: ProfileRestrictions, path: ProfileFieldPath) =>
  restrictions.public.includes(path) || restrictions.read_only.includes(path);

/** The settings without the fields Elasticsearch would reject, as Kibana leaves them out on save. */
export const withPublicSettings = <Settings extends Omit<BoostProfileInput, 'name'>>(
  settings: Settings,
  fieldAccess: ProfileFieldAccess
): Pick<Settings, 'type'> & Partial<Settings> => {
  const { name, ...publicSettings } = withPublicFields(
    { name: '', ...settings } as BoostProfileInput,
    fieldAccess
  );
  return publicSettings as Pick<Settings, 'type'> & Partial<Settings>;
};

export interface ValidBoosts {
  minBoost: number;
  maxBoost: number;
  /** Another valid max boost, to edit a profile with. The same as `maxBoost` when it's fixed. */
  otherMaxBoost: number;
}

/** Boosts the limits accept. */
export const getValidBoosts = (limits: BoostLimits): ValidBoosts => {
  const integersOnly = limits.integersOnly ?? false;
  // At least 1 when the limits allow it, since a max boost must be above 0 and within the ratio.
  const lowest = Math.min(Math.max(limits.minBoost, 1), limits.maxBoost);
  const { min: minBoost } = getBoostInputBounds(integersOnly, lowest, limits.maxBoost);
  const { max: maxBoost } = getBoostInputBounds(
    integersOnly,
    minBoost,
    getHighestAcceptableMaxBoost(minBoost, limits)
  );
  return { minBoost, maxBoost, otherMaxBoost: minBoost };
};

/**
 * The reason Elasticsearch gives for rejecting a request, to check that Kibana passes it on.
 * Elasticsearch must reject it, so the request changes nothing.
 */
export const getEsRejectionReason = async (
  esClient: EsClient,
  request: { method: 'PUT' | 'POST'; path: string; body: object }
): Promise<string> => {
  try {
    await esClient.transport.request(request);
  } catch (error) {
    if (!(error instanceof errors.ResponseError)) {
      throw error;
    }
    const { error: esError } = error.body ?? {};
    return esError?.reason || esError?.caused_by?.reason || error.message;
  }
  throw new Error(`Elasticsearch accepted ${request.method} ${request.path}`);
};

/** An Elastic-managed profile of the type. Which ones Elasticsearch has depends on the project. */
export const getBuiltinProfileName = async (
  esClient: EsClient,
  type: BoostProfileType
): Promise<string> => {
  // The response keys each profile by its name.
  const profiles = await esClient.transport.request<
    Record<string, Pick<BoostProfile, 'is_builtin' | 'type'>>
  >({ method: 'GET', path: '/_boost/profile' });
  const builtin = Object.entries(profiles).find(
    ([, profile]) => profile.is_builtin && profile.type === type
  );
  if (!builtin) {
    throw new Error(`Elasticsearch returned no Elastic-managed ${type} profile`);
  }
  return builtin[0];
};

/** The default rule of the type, which Elasticsearch creates and names. */
export const getDefaultRule = async (
  esClient: EsClient,
  type: BoostProfileType
): Promise<BoostRule> => {
  // Both responses key each profile or rule by its name.
  const [profiles, rules] = await Promise.all([
    esClient.transport.request<Record<string, Pick<BoostProfile, 'type'>>>({
      method: 'GET',
      path: '/_boost/profile',
    }),
    esClient.transport.request<Record<string, BoostRule>>({ method: 'GET', path: '/_boost/rule' }),
  ]);
  const defaultRule = Object.values(rules).find(
    (rule) => isDefaultRule(rule) && profiles[rule.boost_profile]?.type === type
  );
  if (!defaultRule) {
    throw new Error(`Elasticsearch returned no default rule for ${type}`);
  }
  return defaultRule;
};
