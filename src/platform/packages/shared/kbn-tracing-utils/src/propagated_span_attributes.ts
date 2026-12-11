/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Attributes, Context, Span } from '@opentelemetry/api';
import { context, createContextKey, trace } from '@opentelemetry/api';

interface PropagatedSpanAttributesEntry {
  readonly attributes: Attributes;
  readonly expiresAt?: number;
  readonly sourceSpan?: Span;
}

export interface PropagatedSpanAttributesOptions {
  readonly ttlMs?: number;
}

const PROPAGATED_ATTRIBUTES_KEY = createContextKey('kibana.propagated_span_attributes');

/** Runs `fn` in an in-process context whose attributes are copied onto descendant spans. */
export function withPropagatedSpanAttributes<T>(
  attributes: Attributes,
  fn: () => T,
  options?: PropagatedSpanAttributesOptions
): T {
  const active = context.active();
  const existing =
    (active.getValue(PROPAGATED_ATTRIBUTES_KEY) as
      | readonly PropagatedSpanAttributesEntry[]
      | undefined) ?? [];

  const entry: PropagatedSpanAttributesEntry =
    options?.ttlMs !== undefined
      ? {
          attributes,
          expiresAt: Date.now() + options.ttlMs,
          sourceSpan: trace.getSpan(active),
        }
      : { attributes };

  return context.with(active.setValue(PROPAGATED_ATTRIBUTES_KEY, [...existing, entry]), fn);
}

/** Returns merged active propagated span attributes from `ctx`, skipping expired entries. */
export function getPropagatedSpanAttributes(ctx: Context): Attributes | undefined {
  const entries = ctx.getValue(PROPAGATED_ATTRIBUTES_KEY) as
    | readonly PropagatedSpanAttributesEntry[]
    | undefined;
  if (!entries || entries.length === 0) {
    return undefined;
  }

  const now = Date.now();
  let merged: Attributes | undefined;
  for (const entry of entries) {
    const isSourceRecording = entry.sourceSpan?.isRecording() ?? false;
    if (entry.expiresAt !== undefined && !isSourceRecording && now > entry.expiresAt) {
      continue;
    }
    merged = merged ? { ...merged, ...entry.attributes } : { ...entry.attributes };
  }

  return merged;
}
