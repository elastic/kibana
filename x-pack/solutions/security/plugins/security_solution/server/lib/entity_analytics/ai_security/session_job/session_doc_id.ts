/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type {
  SessionKind,
  SessionSource,
} from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';

export interface SessionDocIdInput {
  /** The space. */
  readonly namespace: string;
  /** The source whose native ID names the group. */
  readonly source: SessionSource;
  /** The organisation or tenant the source reported, where it did. */
  readonly tenantId?: string;
  readonly kind: SessionKind;
  /** The group's native ID: the vendor's session ID, or the root process of a launch. */
  readonly nativeId: string;
}

/**
 * The summary's document ID: a hash of the space, source, tenant, kind and native ID. The parts go
 * in as a JSON array, so no value can run into its neighbour, and none is exposed as a second ID.
 * A native ID alone is not unique across tenants or sources.
 */
export const getSessionDocId = ({
  namespace,
  source,
  tenantId,
  kind,
  nativeId,
}: SessionDocIdInput): string =>
  createHash('sha256')
    .update(JSON.stringify([namespace, source, tenantId ?? null, kind, nativeId]))
    .digest('base64url');
