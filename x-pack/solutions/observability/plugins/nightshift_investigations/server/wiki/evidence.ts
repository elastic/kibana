/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_WIKI_EVIDENCE, type WikiEvidence } from '../../common/wiki';

const SOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const MAX_LABEL_LENGTH = 200;
const MAX_URL_LENGTH = 2000;

/** Only web links are kept: evidence is something a person opens in a browser. */
const toUrl = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_URL_LENGTH) {
    return undefined;
  }
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Entries that name a source and carry a usable link or label. Anything else, including a link
 * that is not http(s), is dropped, so stored evidence is always safe to render as a link.
 */
export const toEvidence = (value: unknown): WikiEvidence[] =>
  (Array.isArray(value) ? value : []).flatMap((entry): WikiEvidence[] => {
    if (typeof entry !== 'object' || entry === null) {
      return [];
    }
    const { source, label, url } = entry as Record<string, unknown>;
    if (typeof source !== 'string' || !SOURCE_ID.test(source)) {
      return [];
    }
    const cleanLabel =
      typeof label === 'string' && label.trim().length > 0
        ? label.trim().slice(0, MAX_LABEL_LENGTH)
        : undefined;
    const cleanUrl = toUrl(url);
    if (!cleanLabel && !cleanUrl) {
      return [];
    }
    return [
      {
        source,
        ...(cleanLabel ? { label: cleanLabel } : {}),
        ...(cleanUrl ? { url: cleanUrl } : {}),
      },
    ];
  });

const keyOf = ({ source, url, label }: WikiEvidence) =>
  `${source}|${url ?? `label:${label ?? ''}`}`;

/**
 * The stored evidence with the incoming entries added. An entry for the same source and link
 * replaces the stored one (so a better label wins); a write that omits evidence changes nothing.
 * The newest entries are kept.
 */
export const mergeEvidence = (existing: unknown, incoming: unknown): WikiEvidence[] => {
  const merged = new Map<string, WikiEvidence>();
  for (const entry of [...toEvidence(existing), ...toEvidence(incoming)]) {
    const key = keyOf(entry);
    merged.delete(key);
    merged.set(key, entry);
  }
  return [...merged.values()].slice(-MAX_WIKI_EVIDENCE);
};
