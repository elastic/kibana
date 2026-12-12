/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { JsonSchema } from '../../schema/types';
import { isRecord } from '../../schema/schema_walk';

/** A method's parameter or result: an OpenRPC content descriptor. */
export interface OpenRpcContentDescriptor {
  readonly name: string;
  readonly schema: JsonSchema;
  readonly required?: boolean;
  readonly description?: string;
}

/** A JSON-RPC method, as OpenRPC describes it, with the extensions the emulator reads. */
export interface OpenRpcMethod {
  readonly name: string;
  readonly params: readonly OpenRpcContentDescriptor[];
  /**
   * How `params` is sent: an object of named values, an array in order, or either (the default).
   */
  readonly paramStructure?: 'by-name' | 'by-position' | 'either';
  readonly result?: OpenRpcContentDescriptor;
  readonly summary?: string;
  readonly description?: string;
  /**
   * Set when the one param is the whole `params` value, such as Zabbix's `maintenance.delete`,
   * which takes an array of IDs: OpenRPC can only describe a fixed list of params.
   */
  readonly 'x-params-value'?: true;
  /**
   * Set when `params` may also be an array of objects, each holding the named params, such as
   * Zabbix's `host.update`, which updates each host it is given.
   */
  readonly 'x-params-list'?: true;
  /** Set when the method only reads, as read actions may only call such methods. */
  readonly 'x-read-only'?: true;
}

/** An OpenRPC document, the snapshot format of JSON-RPC sources. */
export interface OpenRpcDocument {
  readonly openrpc: string;
  readonly info: { readonly title: string; readonly version: string };
  readonly methods: readonly OpenRpcMethod[];
  readonly components?: { readonly schemas?: Readonly<Record<string, JsonSchema>> };
}

/** A vendor's JSON-RPC 2.0 API: its methods, and the URLs it answers them at. */
export interface JsonRpcSpec {
  readonly format: 'openrpc';
  readonly document: OpenRpcDocument;
  /**
   * The URLs JSON-RPC requests are posted to, e.g. `https://zabbix.example.com/api_jsonrpc.php`.
   */
  readonly endpoints: readonly string[];
}

export const isJsonRpcSpec = (spec: unknown): spec is JsonRpcSpec =>
  isRecord(spec) && spec.format === 'openrpc' && isRecord(spec.document);

const isContentDescriptor = (value: unknown): boolean =>
  isRecord(value) && typeof value.name === 'string' && isRecord(value.schema);

const isMethod = (value: unknown): boolean =>
  isRecord(value) &&
  typeof value.name === 'string' &&
  Array.isArray(value.params) &&
  value.params.every(isContentDescriptor) &&
  (value.result === undefined || isContentDescriptor(value.result));

/** Reads an OpenRPC document; throws when it isn't one, or names a method twice. */
export const readOpenRpcDocument = (parsed: unknown): OpenRpcDocument => {
  if (
    !isRecord(parsed) ||
    typeof parsed.openrpc !== 'string' ||
    !Array.isArray(parsed.methods) ||
    !parsed.methods.every(isMethod)
  ) {
    throw new Error(
      'The JSON-RPC source is not an OpenRPC document: { openrpc, methods: [{ name, params }] }'
    );
  }
  const document = parsed as unknown as OpenRpcDocument;
  const names = new Set<string>();
  for (const { name } of document.methods) {
    if (names.has(name)) {
      throw new Error(`The OpenRPC document describes the method ${name} more than once`);
    }
    names.add(name);
  }
  return document;
};
