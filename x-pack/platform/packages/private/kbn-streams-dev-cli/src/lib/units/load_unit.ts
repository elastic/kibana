/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import { parse } from 'yaml';
import { createFailError } from '@kbn/dev-cli-errors';
import { streamsUnitSchema } from '@kbn/streams-schema';
import type { StreamsUnit } from '@kbn/streams-schema';

const ENV_PLACEHOLDER = /\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g;

/**
 * Replaces `${env:NAME}` in every string of a parsed document. Substituting after parsing,
 * and only inside string values, means a variable can never change the document's structure.
 */
export const substituteEnv = (
  value: unknown,
  env: NodeJS.ProcessEnv,
  missing: Set<string> = new Set()
): unknown => {
  if (typeof value === 'string') {
    return value.replace(ENV_PLACEHOLDER, (placeholder, name: string) => {
      const replacement = env[name];
      if (replacement === undefined || replacement === '') {
        missing.add(name);
        return placeholder;
      }
      return replacement;
    });
  }
  if (Array.isArray(value)) {
    return value.map((item) => substituteEnv(item, env, missing));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, substituteEnv(item, env, missing)])
    );
  }
  return value;
};

/**
 * Parses unit file content: YAML or JSON, either the bare unit or the `{ unit: ... }`
 * envelope the Kibana API and the map's export use.
 */
export const parseUnit = (
  content: string,
  origin: string,
  env: NodeJS.ProcessEnv = process.env
): StreamsUnit.Configuration => {
  let document: unknown;
  try {
    // YAML is a superset of JSON, so one parser reads both.
    document = parse(content);
  } catch (error) {
    throw createFailError(`${origin} is not valid YAML or JSON: ${(error as Error).message}`);
  }

  const unit = isEnvelope(document) ? document.unit : document;
  const missing = new Set<string>();
  const substituted = substituteEnv(unit, env, missing);
  if (missing.size > 0) {
    throw createFailError(
      `${origin} needs these environment variables: ${[...missing].sort().join(', ')}`
    );
  }

  // A shape check only. Whether the unit compiles is the distributor's call, made on publish.
  const result = streamsUnitSchema.safeParse(substituted);
  if (!result.success) {
    const issues = result.error.issues
      .map(({ path, message }) => `  ${path.join('.') || '(root)'}: ${message}`)
      .join('\n');
    throw createFailError(`${origin} is not a Streams unit:\n${issues}`);
  }
  return result.data;
};

/** Reads and parses a unit file. */
export const loadUnitFile = (
  path: string,
  env: NodeJS.ProcessEnv = process.env
): StreamsUnit.Configuration => {
  if (!Fs.existsSync(path)) {
    throw createFailError(`Unit file ${path} does not exist.`);
  }
  return parseUnit(Fs.readFileSync(path, 'utf8'), path, env);
};

const isEnvelope = (document: unknown): document is { unit: unknown } =>
  typeof document === 'object' && document !== null && 'unit' in document;
