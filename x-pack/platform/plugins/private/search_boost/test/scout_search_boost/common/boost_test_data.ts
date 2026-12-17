/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout';
import type { ProfileFieldAccess } from '../../../common/profile_restrictions';
import type { BoostLimitsByType } from '../../../common/types';
import type { ValidBoosts } from './elasticsearch';
import {
  getEsBoostLimits,
  getEsProfileFieldAccess,
  getValidBoosts,
  withPublicSettings,
} from './elasticsearch';

/** The public settings of an indices profile with the boosts. */
export const getIndicesSettings = (
  { minBoost, maxBoost }: ValidBoosts,
  fieldAccess: ProfileFieldAccess
) =>
  withPublicSettings(
    {
      type: 'indices',
      min_boost: minBoost,
      max_boost: maxBoost,
      prewarm: true,
      pinned: false,
    } as const,
    fieldAccess
  );

/** The public settings of a data streams profile, with the boosts in each period. */
export const getDataStreamsSettings = (
  { minBoost, maxBoost }: ValidBoosts,
  fieldAccess: ProfileFieldAccess
) => {
  const period = { min_boost: minBoost, max_boost: maxBoost };
  return withPublicSettings(
    {
      type: 'data_streams',
      recent: { ...period, max_age: '1d' },
      standard: { ...period, max_age: '7d' },
      background: period,
    } as const,
    fieldAccess
  );
};

/** Deletes the rules, then the profiles, since Elasticsearch keeps a profile that rules use. */
export const deleteBoostItems = async (
  esClient: EsClient,
  { rules = [], profiles = [] }: { rules?: string[]; profiles?: string[] }
) => {
  for (const name of rules) {
    await esClient.transport.request(
      { method: 'DELETE', path: `/_boost/rule/${encodeURIComponent(name)}` },
      { ignore: [404] }
    );
  }
  for (const name of profiles) {
    await esClient.transport.request(
      { method: 'DELETE', path: `/_boost/profile/${encodeURIComponent(name)}` },
      { ignore: [404] }
    );
  }
};

/** The profile or rule as Elasticsearch stores it, to check what the UI saved. */
export const getBoostItem = async (
  esClient: EsClient,
  kind: 'profile' | 'rule',
  name: string
): Promise<Record<string, unknown> | undefined> => {
  const items = await esClient.transport.request<Record<string, Record<string, unknown>>>({
    method: 'GET',
    path: `/_boost/${kind}`,
  });
  return items[name];
};

/**
 * The profiles, rules, indices, and data stream a suite tests with. Every name starts with the
 * suite's namespace, so suites sharing a server don't delete each other's data.
 */
export const getBoostTestData = (namespace: string) => {
  const indicesProfile = `${namespace}-fast`;
  const dataStreamsProfile = `${namespace}-recent`;

  const patternRule = `${namespace}-pattern`;
  const exactRule = `${namespace}-exact`;
  const dataStreamsRule = `${namespace}-logs`;
  const priorityExactRule = `${namespace}-priority-exact`;
  const priorityWildcardRule = `${namespace}-priority-wildcard`;

  const productsIndex = `${namespace}-boost-products`;
  const reviewsIndex = `${namespace}-boost-reviews`;
  const hiddenIndex = `${namespace}-boost-hidden`;
  const priorityIndex = `${namespace}-priority-orders`;
  const dataStream = `${namespace}-stream-default`;
  const deletableDataStream = `${namespace}-stream-deletable`;
  // The project's `logs-*-*` template can't be used here, so the data stream has its own.
  const dataStreamTemplate = `${namespace}-stream`;
  // In hours, since Elasticsearch returns a retention in the unit it was set in.
  const dataStreamRetention = '36h';

  const profileNames = [indicesProfile, dataStreamsProfile];

  /** The profiles, with boosts that the limits Elasticsearch sets accept. */
  const getProfiles = (limits: BoostLimitsByType, fieldAccess: ProfileFieldAccess) => ({
    [indicesProfile]: getIndicesSettings(getValidBoosts(limits.indices), fieldAccess),
    [dataStreamsProfile]: getDataStreamsSettings(getValidBoosts(limits.data_streams), fieldAccess),
  });

  const rules = {
    [patternRule]: {
      index_pattern: `${namespace}-boost-*`,
      boost_profile: indicesProfile,
      priority: 0,
    },
    [exactRule]: { index_pattern: productsIndex, boost_profile: indicesProfile, priority: 0 },
    [dataStreamsRule]: {
      index_pattern: `${namespace}-stream-*`,
      boost_profile: dataStreamsProfile,
      priority: 0,
    },
    // A higher priority beats a more specific pattern.
    [priorityExactRule]: {
      index_pattern: priorityIndex,
      boost_profile: indicesProfile,
      priority: 0,
    },
    [priorityWildcardRule]: {
      index_pattern: `${namespace}-priority-*`,
      boost_profile: indicesProfile,
      priority: 5,
    },
  };

  const indices = [productsIndex, reviewsIndex, hiddenIndex, priorityIndex];

  const remove = async (esClient: EsClient) => {
    await deleteBoostItems(esClient, {
      rules: Object.keys(rules),
      profiles: profileNames,
    });
    for (const name of [dataStream, deletableDataStream]) {
      await esClient.indices.deleteDataStream({ name }, { ignore: [404] });
    }
    await esClient.indices.deleteIndexTemplate({ name: dataStreamTemplate }, { ignore: [404] });
    // Without `ignore_unavailable`, one missing index leaves the others in place.
    await esClient.indices.delete(
      { index: indices, expand_wildcards: 'all', ignore_unavailable: true },
      { ignore: [404] }
    );
  };

  const create = async (esClient: EsClient) => {
    const profiles = getProfiles(
      await getEsBoostLimits(esClient),
      await getEsProfileFieldAccess(esClient)
    );
    for (const [name, body] of Object.entries(profiles)) {
      await esClient.transport.request({ method: 'PUT', path: `/_boost/profile/${name}`, body });
    }
    for (const [name, body] of Object.entries(rules)) {
      await esClient.transport.request({ method: 'PUT', path: `/_boost/rule/${name}`, body });
    }
    await esClient.indices.create({ index: productsIndex });
    await esClient.indices.create({ index: reviewsIndex });
    await esClient.indices.create({ index: hiddenIndex, settings: { 'index.hidden': true } });
    await esClient.indices.create({ index: priorityIndex });
    await esClient.indices.putIndexTemplate({
      name: dataStreamTemplate,
      index_patterns: [`${namespace}-stream-*`],
      data_stream: {},
      priority: 500,
      template: { lifecycle: { data_retention: dataStreamRetention } },
    });
    await esClient.indices.createDataStream({ name: dataStream });
    // Gives the simulation a size to report.
    await esClient.index({ index: productsIndex, document: { name: 'product' }, refresh: true });
    await esClient.index({
      index: dataStream,
      op_type: 'create',
      document: { '@timestamp': new Date().toISOString() },
      refresh: true,
    });
  };

  return {
    namespace,
    indicesProfile,
    dataStreamsProfile,
    patternRule,
    exactRule,
    dataStreamsRule,
    priorityExactRule,
    priorityWildcardRule,
    productsIndex,
    reviewsIndex,
    hiddenIndex,
    priorityIndex,
    dataStream,
    deletableDataStream,
    dataStreamRetention,
    /** Removes anything a previous run left, then creates the data. */
    setUp: async (esClient: EsClient) => {
      await remove(esClient);
      await create(esClient);
    },
    tearDown: remove,
  };
};
