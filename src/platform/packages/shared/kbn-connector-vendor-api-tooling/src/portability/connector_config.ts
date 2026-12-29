/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import type { Placeholders } from './placeholders';
import type { DeclarativeSchema } from './schema_to_declarative';
import { resolveRef, toDeclarative, toJsonSchema } from './schema_to_declarative';
import type { UrlConfig } from './to_request';

/** The config fields of a connector, without its secrets, and the values a run gives them. */
export interface PortConfig extends UrlConfig {
  readonly schema: {
    readonly type: 'object';
    readonly additionalProperties: false;
    readonly properties: Record<string, DeclarativeSchema>;
    readonly required?: string[];
  };
  /** The value of each config field in a run. */
  readonly values: Record<string, unknown>;
  /** Another value for a field with a default, to find the hosts that depend on it. */
  readonly variants: Record<string, unknown>;
  /** The placeholder tokens of the config, which every run of an action starts with. */
  readonly tokens: ReadonlyArray<readonly [string | number, string]>;
  derivedFields?: string[];
}

const SECRET_NAME = /secret|password|token|key|credential|private/i;

/**
 * The connector's config fields, without its secrets; a URL field the requests start with becomes
 * `baseUrl`, as declarative requests can only take their origin from `config.baseUrl`.
 */
export const configOf = (spec: ConnectorSpec, placeholders: Placeholders): PortConfig => {
  if (!spec.schema) {
    return {
      schema: { type: 'object', additionalProperties: false, properties: {} },
      values: {},
      variants: {},
      urlFields: [],
      tokens: [...placeholders.byToken.entries()],
    };
  }
  const root = toJsonSchema(spec.schema);
  const declarative = toDeclarative(root, root, 'config', []);
  const properties: Record<string, DeclarativeSchema> = {};
  const values: Record<string, unknown> = {};
  const variants: Record<string, unknown> = {};
  const urlFields: string[] = [];
  for (const [name, property] of Object.entries(declarative.properties ?? {})) {
    const raw = resolveRef(root, root.properties?.[name] ?? {});
    const sensitive =
      JSON.stringify(raw).includes('"sensitive":true') ||
      (SECRET_NAME.test(name) && property.format !== 'uri');
    if (sensitive) {
      continue;
    }
    properties[name] = property;
    const isUrl = property.format === 'uri' || /url$|endpoint|^host$|baseurl/i.test(name);
    if (Array.isArray(property.enum)) {
      values[name] = property.default ?? property.enum[0];
      variants[name] = property.enum.find((value) => value !== values[name]);
    } else if (property.default !== undefined && !isUrl) {
      values[name] = property.default;
      variants[name] = property.type === 'string' ? `${property.default}x` : undefined;
    } else if (isUrl) {
      const url = `https://${placeholders.string(`config.${name}`)}.example.com`;
      values[name] = url;
      placeholders.byToken.set(url, `config.${name}`);
      urlFields.push(name);
    } else if (property.type === 'string') {
      values[name] = placeholders.string(`config.${name}`, property.sampleHint);
    } else if (property.type === 'integer' || property.type === 'number') {
      values[name] = placeholders.number(`config.${name}`);
    } else {
      values[name] = property.type === 'boolean' ? true : {};
    }
  }
  const { required } = declarative;
  return {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties,
      ...(required && { required: required.filter((name) => name in properties) }),
    },
    values,
    urlFields,
    variants: Object.fromEntries(
      Object.entries(variants).filter(([, value]) => value !== undefined)
    ),
    tokens: [...placeholders.byToken.entries()],
  };
};
