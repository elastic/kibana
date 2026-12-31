/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tokenizeTemplate } from './template_filters';
import type { DeclarativeJsonSchema } from './types';

/**
 * The config properties that may decide where a request goes. Inputs never do.
 *
 * - `urlFields` hold a whole base URL, and are checked against the allowed hosts when saved.
 * - `hostValues` are enums whose values can be part of a hostname, such as a region.
 */
export interface OriginConfig {
  urlFields: ReadonlySet<string>;
  hostValues: ReadonlyMap<string, readonly string[]>;
}

const HOST_LABEL = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?';
const HOST_VALUE = new RegExp(`^${HOST_LABEL}(?:\\.${HOST_LABEL})*$`, 'i');
const URL_FIELD_PREFIX = /^\{\{\s*config\.([a-zA-Z0-9_]+)\s*\}\}([\s\S]*)$/;
const AUTHORITY = /^(https?:\/\/)([^/?#]*)([\s\S]*)$/i;
const CONFIG_REF = /\{\{\s*config\.([a-zA-Z0-9_]+)\s*\}\}/g;

export const DEFAULT_ORIGIN_CONFIG: OriginConfig = {
  urlFields: new Set(['baseUrl']),
  hostValues: new Map(),
};

/** Reads which config properties may decide the origin from the config schema. */
export const getOriginConfig = (config: DeclarativeJsonSchema): OriginConfig => {
  const urlFields = new Set(DEFAULT_ORIGIN_CONFIG.urlFields);
  const hostValues = new Map<string, readonly string[]>();
  for (const [name, property] of Object.entries(config.properties ?? {})) {
    if (property.type === 'string') {
      if (property.format === 'uri' && property.meta?.validate?.allowedHosts === true) {
        urlFields.add(name);
      }
      const values = (property.enum ?? []).filter(
        (value): value is string => typeof value === 'string' && HOST_VALUE.test(value)
      );
      if (values.length > 0 && values.length === property.enum?.length) {
        hostValues.set(name, values);
      }
    }
  }
  return { urlFields, hostValues };
};

/** Splits a URL that starts with a config URL field, or returns undefined for any other URL. */
export const splitUrlField = (
  url: string,
  { urlFields }: OriginConfig
): { field: string; suffix: string } | undefined => {
  const match = url.match(URL_FIELD_PREFIX);
  return match && urlFields.has(match[1]) ? { field: match[1], suffix: match[2] } : undefined;
};

/**
 * Fills in the config enums in the hostname of a URL. Other templates are left as they are, so the
 * caller's check still refuses them in the origin.
 */
export const fillHostValues = (
  url: string,
  { hostValues }: OriginConfig,
  config: Record<string, unknown>
): string => {
  const match = url.match(AUTHORITY);
  if (!match) {
    return url;
  }
  const [, scheme, authority, rest] = match;
  const filled = authority.replace(CONFIG_REF, (template, name: string) => {
    const values = hostValues.get(name);
    if (values === undefined) {
      return template;
    }
    const value = config[name];
    if (typeof value !== 'string' || !values.includes(value)) {
      throw new Error(`Declarative request config.${name} must be one of its listed values.`);
    }
    return value;
  });
  return `${scheme}${filled}${rest}`;
};

const HOST_RULE =
  'The origin must be fixed, or come from config: a "uri" property with "allowedHosts" at the start, or a property whose "enum" values are all valid in a hostname.';

/** Why the origin of a templated URL is not allowed, or undefined when it is. */
export const getOriginError = (url: string, originConfig: OriginConfig): string | undefined => {
  if (splitUrlField(url.trim(), originConfig)) {
    return undefined;
  }
  const authority = url.match(AUTHORITY)?.[2];
  if (authority === undefined) {
    // A URL without templates is checked when it is sent.
    return tokenizeTemplate(url).some(({ kind }) => kind === 'ref') ? HOST_RULE : undefined;
  }
  const withoutHostValues = authority.replace(CONFIG_REF, (template, name: string) =>
    originConfig.hostValues.has(name) ? 'x' : template
  );
  return withoutHostValues.includes('{{') ? HOST_RULE : undefined;
};
