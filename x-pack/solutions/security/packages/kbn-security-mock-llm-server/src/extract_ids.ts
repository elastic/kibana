/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const MAX_IDS = 1000;

// Alert Triage batches wrap each alert in `<alert id="...">`; Attack Discovery sends alerts as
// `field,value` lines; JSON tool results carry `"_id": "..."`.
const ID_PATTERNS = [
  /<alert\s+id="([^"]+)"/g,
  /^_id,(\S+)$/gm,
  /"_id"\s*:\s*"([^"]+)"/g,
] as const;

// The Attack Discovery refine step sends no alerts, only the insights from the generate step.
const ID_LIST_PATTERN = /"alertIds"\s*:\s*\[([^\]]*)\]/g;
const QUOTED_PATTERN = /"([^"]+)"/g;

const getListedIds = (text: string): string[] =>
  [...text.matchAll(ID_LIST_PATTERN)].flatMap(([, list]) =>
    [...list.matchAll(QUOTED_PATTERN)].map(([, id]) => id)
  );

// Prompts describe the format with placeholders such as `<alert id="...">`.
const isPlaceholder = (id: string): boolean => /^\.+$/.test(id) || id.includes('{{');

/** Unique alert ids found in the prompt, so answers can reference alerts the caller sent. */
export const extractIds = (text: string): string[] => {
  const found = [
    ...ID_PATTERNS.flatMap((pattern) => [...text.matchAll(pattern)].map(([, id]) => id)),
    ...getListedIds(text),
  ];
  const ids = new Set(found.filter((id) => !isPlaceholder(id)));
  return [...ids].slice(0, MAX_IDS);
};
