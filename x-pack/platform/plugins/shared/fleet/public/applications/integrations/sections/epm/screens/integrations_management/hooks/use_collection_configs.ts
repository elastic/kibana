/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';

import { PACKAGE_POLICY_SAVED_OBJECT_TYPE } from '../../../../../../../../common/constants';
import type { PackagePolicy } from '../../../../../../../../common/types';
import { sendGetPackagePolicies } from '../../../../../../../hooks';

export type CollectionMethod = 'agentless' | 'agent';

/** What a collection config row shows. */
export interface CollectionConfigRow {
  id: string;
  name: string;
  methods: CollectionMethod[];
  namespace?: string;
  agentPolicyIds: string[];
  agentCount: number;
  packageVersions: Array<{ name: string; version?: string }>;
  updatedAt: string;
  updatedBy: string;
  /** Spike only: rows built from integration policies, before the collection config API exists. */
  isDerived: boolean;
}

/**
 * Spike stand-in for the collection config list API (ingest-dev#10589): one row per integration
 * policy, the backfill's simplest grouping (ingest-dev#11039). Swap for the list API filtered by
 * integration and schema once it exists.
 */
const toRow = (policy: PackagePolicy): CollectionConfigRow => ({
  id: policy.id,
  name: policy.name,
  methods: [policy.supports_agentless ? 'agentless' : 'agent'],
  namespace: policy.namespace,
  agentPolicyIds: policy.policy_ids ?? [],
  agentCount: policy.agents ?? 0,
  packageVersions: policy.package
    ? [{ name: policy.package.name, version: policy.package.version }]
    : [],
  updatedAt: policy.updated_at,
  updatedBy: policy.updated_by,
  isDerived: true,
});

/** Loads the collection configs of one integration when its row is expanded. */
export const useCollectionConfigs = (
  integrationId: string,
  packageNames: readonly string[],
  { enabled }: { enabled: boolean }
) =>
  useQuery(
    ['collectionConfigs', integrationId, packageNames],
    async () => {
      const { data, error } = await sendGetPackagePolicies({
        kuery: `${PACKAGE_POLICY_SAVED_OBJECT_TYPE}.package.name:(${packageNames
          .map((name) => `"${name}"`)
          .join(' or ')})`,
        perPage: 100,
        withAgentCount: true,
      });
      if (error) throw error;
      return { items: (data?.items ?? []).map(toRow), total: data?.total ?? 0 };
    },
    { enabled }
  );
