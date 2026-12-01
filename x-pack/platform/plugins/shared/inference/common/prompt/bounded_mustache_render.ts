/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Mustache from 'mustache';
import { MustacheRenderLimitError } from './mustache_render_limit_error';

/** Bounds on a single render. Overridable so tests can trip a limit with small inputs. */
export interface MustacheRenderLimits {
  /** Max render passes charged. Each section iteration counts, so this caps total work. */
  maxOperations?: number;
  /** Max characters the render may emit, bounding memory for small templates with large output. */
  maxOutputLength?: number;
  /** Max section nesting, keeping the render off a stack overflow and bounding context lookups. */
  maxDepth?: number;
}

const DEFAULT_LIMITS: Required<MustacheRenderLimits> = {
  maxOperations: 1_000_000,
  maxOutputLength: 1_000_000,
  maxDepth: 100,
};

const LOOKUP_TOKEN_TYPES = new Set(['name', '&', '#', '^']);

// Mustache steps into the data once per dotted segment, and a missed lookup retries in every
// enclosing context. Each lookup is charged that worst case up front, so hits are overcharged.
const tokenCost = ([type, value]: string[], contextDepth: number): number =>
  LOOKUP_TOKEN_TYPES.has(type) ? value.split('.').length * contextDepth : 1;

class BoundedWriter extends Mustache.Writer {
  private operations = 0;
  private outputLength = 0;
  private depth = 0;

  constructor(private readonly limits: Required<MustacheRenderLimits>) {
    super();
  }

  private chargeOperations(tokens: string[][]): void {
    const contextDepth = this.depth + 1;
    this.operations += tokens.reduce((sum, token) => sum + tokenCost(token, contextDepth), 1);
    if (this.operations > this.limits.maxOperations) {
      throw new MustacheRenderLimitError(
        `Template exceeds the maximum render complexity of ${this.limits.maxOperations} operations.`
      );
    }
  }

  private chargeOutput(value: unknown): void {
    if (value === undefined || value === null) {
      return;
    }
    this.outputLength += typeof value === 'string' ? value.length : String(value).length;
    if (this.outputLength > this.limits.maxOutputLength) {
      throw new MustacheRenderLimitError(
        `Template exceeds the maximum rendered length of ${this.limits.maxOutputLength} characters.`
      );
    }
  }

  renderTokens(
    tokens: string[][],
    context: Mustache.Context,
    partials?: Parameters<Mustache.Writer['renderTokens']>[2],
    originalTemplate?: string,
    config?: Parameters<Mustache.Writer['renderTokens']>[4]
  ): string {
    this.chargeOperations(tokens);
    this.depth += 1;
    // Depth 1 is the root pass, so section nesting is one less.
    if (this.depth - 1 > this.limits.maxDepth) {
      throw new MustacheRenderLimitError(
        `Template exceeds the maximum section nesting depth of ${this.limits.maxDepth}.`
      );
    }
    try {
      return super.renderTokens(tokens, context, partials, originalTemplate, config);
    } finally {
      this.depth -= 1;
    }
  }

  unescapedValue(token: string[], context: Mustache.Context): string {
    const value = super.unescapedValue(token, context);
    this.chargeOutput(value);
    return value;
  }

  escapedValue(
    token: string[],
    context: Mustache.Context,
    config?: Parameters<Mustache.Writer['escapedValue']>[2]
  ): string {
    const value = super.escapedValue(token, context, config);
    this.chargeOutput(value);
    return value;
  }

  rawValue(token: string[]): string {
    const value = super.rawValue(token);
    this.chargeOutput(value);
    return value;
  }
}

/**
 * Renders a Mustache template with bounded work, output, and nesting so a caller-supplied template
 * cannot stall the event loop or exhaust memory. Throws `MustacheRenderLimitError` when a limit is
 * hit. Uses a fresh writer per call to keep these templates out of Mustache's global, never-evicted
 * cache.
 */
export function renderBoundedMustache(
  template: string,
  view: unknown,
  limits: MustacheRenderLimits = {}
): string {
  const resolved: Required<MustacheRenderLimits> = {
    maxOperations: limits.maxOperations ?? DEFAULT_LIMITS.maxOperations,
    maxOutputLength: limits.maxOutputLength ?? DEFAULT_LIMITS.maxOutputLength,
    maxDepth: limits.maxDepth ?? DEFAULT_LIMITS.maxDepth,
  };
  return new BoundedWriter(resolved).render(template, view);
}
