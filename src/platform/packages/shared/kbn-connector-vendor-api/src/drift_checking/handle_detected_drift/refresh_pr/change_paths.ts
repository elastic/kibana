/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const MAX_NAME_LENGTH = 80;

// A composition selector that is a whole segment of a path, `…/oneOf[subschema #1]/…`; one stuck
// to a property's name, `payload-oneOf[…]`, is part of that name, as the field type lookup reads it.
const SELECTOR_SEGMENT = /(^|\/)(?:allOf|oneOf|anyOf)\[([^\]]*)\](?=\/|$)/g;

/** A path without its selector segments, `a/allOf[x]/b` as `a//b`. */
export const withoutSelectors = (path: string): string => path.replace(SELECTOR_SEGMENT, '$1');

/** `clusters/items/allOf[#/components/schemas/Cluster]/status` as `clusters/status`. */
export const tidy = (path: string): string => {
  const shorter = withoutSelectors(path)
    .replace(/(^|\/)items(?=\/|$)/g, '$1')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/|\/$/g, '');
  return shorter === '' ? path : shorter;
};

const shortName = (name: string): string =>
  name.length > MAX_NAME_LENGTH ? `…${name.slice(-(MAX_NAME_LENGTH - 1))}` : name;

/**
 * The field a path ends in, `document/children/componentProperties/additionalProperties/value` as
 * `value`: the type says what it is, and the path only says where it sits in a schema that is
 * often shared. A map's values keep the name of the map (`labels/additionalProperties`).
 */
export const fieldOf = (path: string): string => {
  const tidied = tidy(path);
  // Nothing but composition selectors are left: the root of a shape, named by the schema the last
  // one selects, `allOf[#/…/baseItem]/allOf[subschema #1: entity]` as `entity`.
  const selectors = [...tidied.matchAll(SELECTOR_SEGMENT)];
  const onlySelectors = withoutSelectors(tidied).replace(/\//g, '') === '';
  if (selectors.length > 0 && onlySelectors) {
    const [, , selected] = selectors[selectors.length - 1];
    const named = selected.includes(': ')
      ? selected.slice(selected.lastIndexOf(': ') + 2)
      : selected.slice(selected.lastIndexOf('/') + 1);
    return shortName(named.trim());
  }
  const segments = tidied.split('/');
  const last = segments[segments.length - 1];
  const name =
    last === 'additionalProperties' && segments.length > 1
      ? `${segments[segments.length - 2]}/additionalProperties`
      : last;
  return shortName(name);
};

/** `#/components/schemas/SlotContentId` as `SlotContentId`; an inline schema keeps its number. */
const variantName = (variant: string): string =>
  variant
    .trim()
    .replace(/^#\/components\/schemas\//, '')
    .replace(/^#/, '');

export const variantNames = (list: string): string[] =>
  list
    .split(',')
    .map(variantName)
    .filter((name) => name !== '');

/** The schema a path ends by selecting, `…/allOf[subschema #2: outlookItem]` as `outlookItem`. */
export const baseNameOf = (path: string): string | undefined => {
  const selected = /(?:^|\/)(?:allOf|oneOf|anyOf)\[([^\]]*)\]$/.exec(path)?.[1];
  if (selected === undefined) {
    return undefined;
  }
  const name = (
    selected.includes(': ')
      ? selected.slice(selected.lastIndexOf(': ') + 2)
      : selected.slice(selected.lastIndexOf('/') + 1)
  ).trim();
  return name === '' || name.startsWith('subschema') ? undefined : name;
};
