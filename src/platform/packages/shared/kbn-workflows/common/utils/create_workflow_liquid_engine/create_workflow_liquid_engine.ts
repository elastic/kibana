/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FS, LiquidOptions } from 'liquidjs';
import { Liquid } from 'liquidjs';
import { pickObjectFields } from '../pick_object_fields/pick_object_fields';

/**
 * LiquidJS tags supported in workflow templates.
 * Tags not in this set are removed from the engine.
 */
export const LIQUID_ALLOWED_TAGS = new Set([
  'assign',
  'for',
  'capture',
  'case',
  'comment',
  'decrement',
  'increment',
  'cycle',
  'if',
  'unless',
  'break',
  'continue',
  'raw',
  'echo',
  'liquid',
  '#',
]);

/**
 * A no-op filesystem implementation for the LiquidJS engine.
 * Workflow templates do not support file operations.
 */
const noopFs: FS = {
  exists: async () => false,
  existsSync: () => false,
  readFile: async (filepath: string) => {
    throw new Error(
      `File reading is not supported in workflow templates. Attempted to read: ${filepath}`
    );
  },
  readFileSync: (filepath: string) => {
    throw new Error(
      `File reading is not supported in workflow templates. Attempted to read: ${filepath}`
    );
  },
  resolve: (_dir: string, file: string, _ext: string) => file,
  contains: async () => false,
};

/**
 * Removes unsupported tags from a LiquidJS engine instance.
 * Any tag not in {@link LIQUID_ALLOWED_TAGS} is deleted, causing
 * LiquidJS to treat it as an unknown tag (parse error).
 */
const removeDisallowedLiquidTags = (engine: Liquid): void => {
  for (const tagName of Object.keys(engine.tags)) {
    if (!LIQUID_ALLOWED_TAGS.has(tagName)) {
      delete engine.tags[tagName];
    }
  }
};

/**
 * Creates a LiquidJS engine configured for workflow templates.
 * Uses an in-memory filesystem, restricts tags to the supported set,
 * and enables ownPropertyOnly.
 *
 * Callers can pass additional {@link LiquidOptions} (e.g. `strictFilters`)
 * which are merged with the enforced defaults.
 */
export const createWorkflowLiquidEngine = (options?: LiquidOptions): Liquid => {
  const { parseLimit = 150_000, renderLimit = 1_000, memoryLimit = 15_000_000 } = options ?? {};

  const engine = new Liquid({
    ...options,
    // Only expose own properties of objects in templates (no prototype chain access)
    ownPropertyOnly: true,
    // Use a no-op filesystem as files are not supported in workflow templates
    fs: noopFs,
    // Disable relative references since file operations are not supported
    relativeReference: false,
    // Use an empty in-memory template store
    templates: {},
    // Default max total characters allowed in a single parse() call
    parseLimit,
    // Default max time in ms allowed for a single render() call
    renderLimit,
    // Default max object allocations (array ops, string ops) per render
    memoryLimit,
    // Enables grouped expressions (e.g. {% if a and (b or c) %})
    groupedExpressions: true,
  });
  removeDisallowedLiquidTags(engine);
  registerWorkflowLiquidFilters(engine);
  return engine;
};

const bytesToBinary = (bytes: Uint8Array): string => {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return binary;
};

const encodeStandardBase64 = (value: string): string =>
  typeof Buffer !== 'undefined'
    ? Buffer.from(value, 'utf8').toString('base64')
    : btoa(bytesToBinary(new TextEncoder().encode(value)));

const decodeBase64Bytes = (encoded: string): Uint8Array =>
  typeof Buffer !== 'undefined'
    ? Buffer.from(encoded, 'base64')
    : Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));

const toBase64Url = (encoded: string): string =>
  encoded.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '');

const fromBase64Url = (value: string): string => {
  const unpadded = value.replace(/={1,2}$/, '');
  const paddingIsValid = unpadded === value || value.length % 4 === 0;
  if (!paddingIsValid || !/^[A-Za-z0-9_-]*$/.test(unpadded) || unpadded.length % 4 === 1) {
    throw new Error('Invalid base64url value');
  }
  const standard = unpadded.replaceAll('-', '+').replaceAll('_', '/');
  const padded = standard + '='.repeat((4 - (unpadded.length % 4)) % 4);
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(decodeBase64Bytes(padded));
};

/**
 * Registers the custom filters required by workflow templates onto the given engine.
 * Called automatically by {@link createWorkflowLiquidEngine}; exposed for testing.
 *
 * Registering centrally here ensures every engine instance (server-side execution,
 * YAML validation, editor evaluation) uses identical filter implementations and
 * eliminates the risk of divergence (e.g. a no-op stub instead of the real function).
 */
export const registerWorkflowLiquidFilters = (engine: Liquid): void => {
  engine.registerFilter('base64url_encode', function (value: unknown): string {
    const text = value == null ? '' : String(value);
    this.context.memoryLimit.use(text.length);
    return toBase64Url(encodeStandardBase64(text));
  });

  engine.registerFilter('base64url_decode', function (value: unknown): string {
    const encoded = value == null ? '' : String(value);
    this.context.memoryLimit.use(encoded.length);
    return fromBase64Url(encoded);
  });

  // Decodes Base64 without interpreting binary data as UTF-8 text.
  engine.registerFilter('base64_decode_bytes', function (value: unknown): Uint8Array {
    const encoded = String(value ?? '');
    this.context.memoryLimit.use(encoded.length);
    return decodeBase64Bytes(encoded);
  });

  // Converts a JSON string to a parsed object; passes non-strings through unchanged.
  engine.registerFilter('json_parse', (value: unknown): unknown => {
    if (typeof value !== 'string') {
      return value;
    }
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  });

  // Converts a plain object to an array of { key, value } pairs.
  engine.registerFilter('entries', (value: unknown): unknown => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return value;
    }
    return Object.entries(value).map(([k, v]) => ({ key: k, value: v }));
  });

  // Keeps only the given dotted-path fields of an object, preserving nested structure.
  // Accepts a single array of paths (| pick: consts.fields) or several string args
  // (| pick: "a", "b").
  engine.registerFilter('pick', (value: unknown, ...args: unknown[]): unknown => {
    const paths = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
    return pickObjectFields(
      value,
      paths.filter((path): path is string => typeof path === 'string')
    );
  });

  // Splits an array into consecutive groups of at most `size` items, so a `foreach` can
  // iterate batches instead of single items
  engine.registerFilter('chunk', (value: unknown, size: unknown): unknown => {
    if (!Array.isArray(value)) {
      return value;
    }
    const groupSize = Math.floor(Number(size));
    const isUsableSize = Number.isInteger(groupSize) && groupSize >= 1;
    if (!isUsableSize) {
      return value.length > 0 ? [value] : [];
    }
    const groups: unknown[][] = [];
    for (let index = 0; index < value.length; index += groupSize) {
      groups.push(value.slice(index, index + groupSize));
    }
    return groups;
  });
};
