/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KiJsonValue } from '@kbn/context-engine-common';
import type { KiDocument } from './http_api/knowledge_indicators';
import { KI_LIFECYCLE_STATUSES, type KiLifecycleStatus } from './step_types/ki';

export const KI_STATUSES = [...KI_LIFECYCLE_STATUSES, 'expired'] as const;
export type KiStatus = (typeof KI_STATUSES)[number];

/** Statuses of KIs that still count as existing: everything except deleted and failed. */
export const KI_NOT_DELETED_STATUSES: readonly KiStatus[] = ['active', 'expired'];

export const isKiJsonRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isKiJsonObject = (
  value: KiJsonValue | undefined
): value is { [key: string]: KiJsonValue } => isKiJsonRecord(value);

const isKiLifecycleStatus = (value: string): value is KiLifecycleStatus =>
  (KI_LIFECYCLE_STATUSES as readonly string[]).includes(value);

export const toOptionalKiLifecycleStatus = (value: unknown): KiLifecycleStatus | undefined => {
  if (typeof value !== 'string' || !isKiLifecycleStatus(value)) {
    return undefined;
  }
  return value;
};

const isKiStatus = (value: string): value is KiStatus =>
  (KI_STATUSES as readonly string[]).includes(value);

export const toOptionalKiStatus = (value: unknown): KiStatus | undefined => {
  if (typeof value !== 'string' || !isKiStatus(value)) {
    return undefined;
  }
  return value;
};

export const readKiDocumentLifecycleStatus = (
  document: KiDocument
): KiLifecycleStatus | undefined =>
  toOptionalKiLifecycleStatus(document.governance?.lifecycle?.status);

export const isKiExpired = (expiresAt?: string): boolean => {
  const expiresAtMs = Date.parse(expiresAt ?? '');
  if (Number.isNaN(expiresAtMs)) {
    return false;
  }
  return expiresAtMs <= Date.now();
};

export const resolveKiStatus = (
  lifecycleStatus?: KiLifecycleStatus,
  expiresAt?: string
): KiStatus => {
  if (lifecycleStatus === 'deleted' || lifecycleStatus === 'verification_failed') {
    return lifecycleStatus;
  }
  if (isKiExpired(expiresAt)) {
    return 'expired';
  }
  return 'active';
};
