/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertOutcomeSource } from '../types';
import { elasticV1AlertsAdapter } from './elastic_v1';
import type { ProviderAdapter } from './types';

export type { AdapterContext, ProviderAdapter, ReportedCheck } from './types';
export { ELASTIC_V1_ADAPTER_ID, ELASTICSEARCH_CONNECTOR_TYPE_ID } from './elastic_v1';

const ADAPTER_LIST: readonly ProviderAdapter[] = [elasticV1AlertsAdapter];

const ADAPTERS_BY_ID: ReadonlyMap<string, ProviderAdapter> = new Map(
  ADAPTER_LIST.map((adapter) => [adapter.id, adapter])
);

const ADAPTERS_BY_SOURCE: ReadonlyMap<AlertOutcomeSource, readonly ProviderAdapter[]> = new Map([
  ['elastic', [elasticV1AlertsAdapter]],
]);

export const getProviderAdapterById = (id: string): ProviderAdapter | undefined =>
  ADAPTERS_BY_ID.get(id);

export const getProviderAdaptersForSource = (
  source: AlertOutcomeSource
): readonly ProviderAdapter[] => ADAPTERS_BY_SOURCE.get(source) ?? [];
