/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DISCOVERY_FOCUS_QUERY_PARAM } from '../../paths';
import type { DiscoveryFocus, DiscoveryGroupId } from './discovery_types';

const isDiscoveryGroupId = (value: string): value is DiscoveryGroupId =>
  value === 'fact' || value === 'entity';

const groupFromKiType = (type: string): DiscoveryGroupId | undefined => {
  if (type.startsWith('fact.')) {
    return 'fact';
  }
  if (type.startsWith('entity.')) {
    return 'entity';
  }
  return undefined;
};

export const serializeDiscoveryFocus = (focus: DiscoveryFocus): string | undefined => {
  if (focus.level === 'root') {
    return undefined;
  }
  if (focus.level === 'group') {
    return `group:${focus.group}`;
  }
  return `type:${focus.type}`;
};

export const parseDiscoveryFocus = (
  value: string | null | undefined
): DiscoveryFocus => {
  if (value === null || value === undefined || value.length === 0) {
    return { level: 'root' };
  }
  const colon = value.indexOf(':');
  if (colon < 1) {
    return { level: 'root' };
  }
  const kind = value.slice(0, colon);
  const payload = value.slice(colon + 1);
  if (payload.length === 0) {
    return { level: 'root' };
  }
  if (kind === 'group') {
    if (!isDiscoveryGroupId(payload)) {
      return { level: 'root' };
    }
    return { level: 'group', group: payload };
  }
  if (kind === 'type') {
    const group = groupFromKiType(payload);
    if (group === undefined) {
      return { level: 'root' };
    }
    return { level: 'type', group, type: payload };
  }
  return { level: 'root' };
};

const searchParamsFromSearch = (search: string): URLSearchParams => {
  const raw = search.startsWith('?') ? search.slice(1) : search;
  return new URLSearchParams(raw);
};

export const readDiscoveryFocusFromSearch = (search: string): DiscoveryFocus => {
  const value = searchParamsFromSearch(search).get(DISCOVERY_FOCUS_QUERY_PARAM);
  return parseDiscoveryFocus(value);
};

export const writeDiscoveryFocusToSearch = (
  search: string,
  focus: DiscoveryFocus
): string => {
  const params = searchParamsFromSearch(search);
  const serialized = serializeDiscoveryFocus(focus);
  if (serialized === undefined) {
    params.delete(DISCOVERY_FOCUS_QUERY_PARAM);
  } else {
    params.set(DISCOVERY_FOCUS_QUERY_PARAM, serialized);
  }
  const next = params.toString();
  return next.length > 0 ? `?${next}` : '';
};