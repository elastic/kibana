/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { BoostPeriodSizes, SimulateBoostResponse } from '../../common/types';

interface SimulatedEntry {
  matches?: Array<{ name: string }>;
  storage_size_in_bytes?: number;
  storage_sizes_in_bytes?: BoostPeriodSizes;
  storage_size_error?: unknown;
}

export interface SimulateResponse {
  total_storage?: {
    storage_size_in_bytes?: number;
    storage_sizes_in_bytes?: BoostPeriodSizes;
    error?: unknown;
  };
  data_streams?: Record<string, SimulatedEntry>;
  indices?: Record<string, SimulatedEntry>;
}

// Simulate rejects `is_builtin`, which saved rules and profiles have.
const withoutIsBuiltin = <T extends object>(definition: T): T => {
  const { is_builtin: _, ...rest } = definition as T & { is_builtin?: boolean };
  return rest as T;
};

export const simulateBoost = (
  client: ElasticsearchClient,
  target: { rule: object } | { profile: object },
  signal?: AbortSignal
): Promise<SimulateResponse> =>
  client.transport.request<SimulateResponse>(
    {
      method: 'POST',
      path: '/_boost/simulate',
      querystring: { storage_size: true },
      body:
        'rule' in target
          ? { rule: withoutIsBuiltin(target.rule) }
          : { profile: withoutIsBuiltin(target.profile) },
    },
    { signal }
  );

const sumPeriods = ({ recent, standard, background }: BoostPeriodSizes) =>
  recent + standard + background;

export const toSimulationSizes = ({
  total_storage: total,
  data_streams: dataStreams = {},
  indices = {},
}: SimulateResponse): Pick<SimulateBoostResponse, 'periodSizes' | 'storageSizes'> => {
  const storageSizes: Record<string, number> = {};
  Object.entries(indices).forEach(([name, { storage_size_in_bytes: size }]) => {
    if (size !== undefined) storageSizes[name] = size;
  });
  Object.entries(dataStreams).forEach(([name, { storage_sizes_in_bytes: sizes }]) => {
    if (sizes) storageSizes[name] = sumPeriods(sizes);
  });

  const hasUnsizedDataStream = Object.values(dataStreams).some(
    ({ storage_size_error: error }) => error !== undefined
  );
  return {
    periodSizes:
      hasUnsizedDataStream || total?.error !== undefined
        ? undefined
        : total?.storage_sizes_in_bytes,
    storageSizes,
  };
};

export const getOutrankedByRuleNames = (
  { data_streams: dataStreams = {}, indices = {} }: SimulateResponse,
  ruleName: string
): Record<string, string> => {
  const outrankedBy: Record<string, string> = {};
  Object.entries({ ...indices, ...dataStreams }).forEach(([name, { matches = [] }]) => {
    const appliedRuleName = matches[0]?.name;
    if (appliedRuleName !== undefined && appliedRuleName !== ruleName) {
      outrankedBy[name] = appliedRuleName;
    }
  });
  return outrankedBy;
};
