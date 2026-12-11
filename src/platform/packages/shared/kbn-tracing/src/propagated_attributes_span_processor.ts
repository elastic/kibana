/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Context } from '@opentelemetry/api';
import type { ReadableSpan, Span, SpanProcessor } from '@opentelemetry/sdk-trace';
import { getPropagatedSpanAttributes } from '@kbn/tracing-utils';

/** Copies in-process propagated attributes from the parent context onto newly started spans. */
export class PropagatedAttributesSpanProcessor implements SpanProcessor {
  onStart(span: Span, parentContext: Context): void {
    if (!span.isRecording?.()) {
      return;
    }

    const attributes = getPropagatedSpanAttributes(parentContext);
    if (!attributes) {
      return;
    }

    for (const [key, value] of Object.entries(attributes)) {
      if (value === undefined || Object.prototype.hasOwnProperty.call(span.attributes, key)) {
        continue;
      }
      span.setAttribute(key, value);
    }
  }

  onEnd(_span: ReadableSpan): void {}

  async forceFlush(): Promise<void> {}

  async shutdown(): Promise<void> {}
}
