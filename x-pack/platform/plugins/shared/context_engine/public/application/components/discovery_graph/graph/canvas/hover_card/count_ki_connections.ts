/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KiDocumentReference } from '../../../../../../../common/http_api/knowledge_indicators';

const hasUri = (reference: KiDocumentReference | null): reference is KiDocumentReference =>
  reference != null && typeof reference.uri === 'string' && reference.uri.length > 0;

export const countKiConnections = (
  references: Array<KiDocumentReference | null> | undefined
): number => {
  if (!Array.isArray(references)) {
    return 0;
  }
  return references.filter(hasUri).length;
};
