/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PageEntryPoint } from './unit_types';
import { toFromApp } from './unit_value_sets';

interface ResolveEntryPointInput {
  isFirstView: boolean;
  navigationType?: string;
  taggedEntryPoint?: string;
  previousAppId?: string;
}

export const resolveEntryPoint = ({
  isFirstView,
  navigationType,
  taggedEntryPoint,
  previousAppId,
}: ResolveEntryPointInput): { entry_point: PageEntryPoint; from_app?: string } => {
  if (!isFirstView) return { entry_point: 'in_app' };
  if (navigationType === 'reload' && !previousAppId) return { entry_point: 'reload' };
  if (taggedEntryPoint === 'onboarding') return { entry_point: 'onboarding' };
  if (!previousAppId) return { entry_point: 'link' };
  return { entry_point: 'navigation', from_app: toFromApp(previousAppId) };
};

export const readNavigationType = (): string | undefined => {
  const [entry] = performance.getEntriesByType?.('navigation') ?? [];
  return entry && 'type' in entry ? String(entry.type) : undefined;
};
