/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isIsoDateTime } from '../../common/iso_date_time';
import {
  conversationIdFromUri,
  KI_URI_SCHEME_SESSION,
  kiIdFromUri,
  parseKiUri,
} from '../../common/ki_uri';
import { KI_REFERENCE_RELATIONS, type KiReferenceRelation } from '../../common/step_types/ki';
import type {
  KiDocumentReference,
  KiReferenceView,
} from '../../common/http_api/knowledge_indicators';
import type { FoundKiReferenceTarget } from './ki_reference_targets';

/** Older relationships stored only which end a `relates_to` reference is. */
const LEGACY_END_DESCRIPTIONS: ReadonlySet<string> = new Set(['from', 'to']);

const isKnownRelation = (relation: string | undefined): relation is KiReferenceRelation =>
  KI_REFERENCE_RELATIONS.some((knownRelation) => knownRelation === relation);

const toKiReferenceView = (
  uri: string,
  { relation: storedRelation, description }: KiDocumentReference,
  targets: Record<string, FoundKiReferenceTarget>
): KiReferenceView => {
  const relation = isKnownRelation(storedRelation) ? storedRelation : 'other';
  const label = (typeof description === 'string' && description.trim()) || undefined;

  const kiId = kiIdFromUri(uri);
  if (kiId !== undefined) {
    const found = targets[uri];
    const storedLabel =
      relation === 'relates_to' && label !== undefined && LEGACY_END_DESCRIPTIONS.has(label)
        ? undefined
        : label;
    const kiLabel = found?.title?.trim() || storedLabel;
    return {
      uri,
      relation,
      kind: 'ki',
      id: kiId,
      ...(kiLabel !== undefined && { label: kiLabel }),
      ...(found !== undefined && { target: { index: found.index, status: found.status } }),
    };
  }

  const conversationId = conversationIdFromUri(uri);
  if (conversationId !== undefined) {
    return {
      uri,
      relation,
      kind: 'conversation',
      id: conversationId,
      ...(label !== undefined && { label }),
    };
  }

  if (parseKiUri(uri)?.scheme === KI_URI_SCHEME_SESSION) {
    return isIsoDateTime(label)
      ? { uri, relation, kind: 'session_turn', date: label }
      : { uri, relation, kind: 'other' };
  }

  return { uri, relation, kind: 'other', ...(label !== undefined && { label }) };
};

/** Turns stored references into references ready to show, labelled from the KIs they point at. */
export const toKiReferenceViews = (
  references: ReadonlyArray<KiDocumentReference | null> | undefined,
  targets: Record<string, FoundKiReferenceTarget>
): KiReferenceView[] =>
  (Array.isArray(references) ? references : []).flatMap((reference: KiDocumentReference | null) =>
    typeof reference?.uri === 'string' && reference.uri.length > 0
      ? [toKiReferenceView(reference.uri, reference, targets)]
      : []
  );
