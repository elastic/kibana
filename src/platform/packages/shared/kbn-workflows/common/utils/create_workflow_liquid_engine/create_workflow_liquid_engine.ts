/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { toValue } from 'liquidjs';
import type { SafeLiquidEngine, SafeLiquidEngineOptions } from '@kbn/liquid-engine';
import { createSafeLiquidEngine } from '@kbn/liquid-engine';
import { registerAesGcmFilters } from './aes_gcm';
import { registerDigestFilters } from './digest';
import { registerJwtFilters } from './jwt';
import { flattenObjectKeys } from '../flatten_object_keys/flatten_object_keys';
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
 * Creates a LiquidJS engine configured for workflow templates.
 * Built on {@link createSafeLiquidEngine}: no file loading, tags restricted to
 * {@link LIQUID_ALLOWED_TAGS}, and ownPropertyOnly enabled.
 *
 * Callers can pass additional options (e.g. `strictFilters`) which are merged
 * with the enforced defaults. The options that control file loading and the
 * tag allowlist are fixed and cannot be passed.
 */
export const createWorkflowLiquidEngine = (
  options?: Omit<SafeLiquidEngineOptions, 'allowedTags'>
): SafeLiquidEngine => {
  const { parseLimit = 150_000, renderLimit = 1_000, memoryLimit = 15_000_000 } = options ?? {};

  const engine = createSafeLiquidEngine({
    ...options,
    allowedTags: LIQUID_ALLOWED_TAGS,
    // Default max total characters allowed in a single parse() call
    parseLimit,
    // Default max time in ms allowed for a single render() call
    renderLimit,
    // Default max object allocations (array ops, string ops) per render
    memoryLimit,
    // Enables grouped expressions (e.g. {% if a and (b or c) %})
    groupedExpressions: true,
  });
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
export const registerWorkflowLiquidFilters = (engine: SafeLiquidEngine): void => {
  registerDigestFilters(engine);
  registerJwtFilters(engine);
  registerAesGcmFilters(engine);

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

  // Flattens a nested object into one whose keys are the dotted paths to its leaves, so a name
  // that was split on its dots (`{ session: { ips } }`) reads as one entry again (`session.ips`).
  // `toValue` unwraps Liquid literals such as `nil`, which evaluate to Drop instances.
  engine.registerFilter('flatten_keys', function (value: unknown): unknown {
    return flattenObjectKeys(toValue(value), (size) => this.context.memoryLimit.use(size));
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
