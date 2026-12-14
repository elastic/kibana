/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { z } from '@kbn/zod/v4';

/**
 * Annotations in the shape the browser's `registerTool` accepts. The MCP
 * server renames them on its listing side (`readOnly`, `consequential`,
 * `untrustedContent`); assertions must name the surface they read.
 */
export interface ToolAnnotations {
  readOnlyHint: boolean;
  consequentialHint: boolean;
  untrustedContentHint: boolean;
  /** `true` routes the tool through the MCP third-party/debugging category. */
  debugging: boolean;
}

export type ToolAvailability = { status: 'available' } | { status: 'unavailable'; reason: string };

/**
 * Authored error codes. Each has a fixed meaning so an agent can repair
 * its call instead of guessing. `hint` on a failure is the repair text.
 */
export const TOOL_ERROR_CODES = [
  'invalid_input',
  'unavailable',
  'denied',
  'stale_target',
  'busy',
  'cancelled',
  'deadline_exceeded',
  'query_failed',
  'output_too_large',
  'unknown_outcome',
  'internal',
] as const;

export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number];

/**
 * What the tool believes happened to application state.
 * - `none`: nothing was dispatched.
 * - `applied`: the effect was committed (the handler reported it).
 * - `unknown`: the effect may have been committed but the outcome was lost.
 */
export type ToolEffect = 'none' | 'applied' | 'unknown';

export interface ToolSuccess<TData> {
  ok: true;
  callId: string;
  data: TData;
}

export interface ToolFailure {
  ok: false;
  callId: string;
  code: ToolErrorCode;
  effect: ToolEffect;
  message: string;
  hint?: string;
}

/** The envelope an agent receives. Always an object; never a thrown error. */
export type ToolResult<TData> = ToolSuccess<TData> | ToolFailure;

/** What a handler returns. The pipeline adds `callId` and enforces limits. */
export type ToolOutcome<TData> =
  | { ok: true; data: TData }
  | { ok: false; code: ToolErrorCode; effect: ToolEffect; message: string; hint?: string };

export interface ToolExecutionOptions {
  /** Aborted by caller cancellation or by the deadline. */
  signal: AbortSignal;
  callId: string;
  /**
   * Call once the effect is committed (at the dispatch boundary). After this,
   * cancellation and deadline failures are reported with `effect: 'unknown'`
   * instead of `'none'`.
   */
  markApplied: () => void;
}

export interface ToolLimits {
  /** End-to-end deadline covering validation, dispatch and waiting. */
  deadlineMs: number;
  maxInputBytes: number;
  maxOutputBytes: number;
}

/** Experiment defaults from the PRD; adopters may tighten per tool. */
export const DEFAULT_TOOL_LIMITS: ToolLimits = {
  deadlineMs: 30_000,
  maxInputBytes: 4 * 1024,
  maxOutputBytes: 8 * 1024,
};

export interface ToolExample {
  name: string;
  input: unknown;
  expect: { ok: true } | { ok: false; code: ToolErrorCode };
}

/**
 * A tool definition is plain data over an adopter-declared context `TCtx`.
 * Nothing here touches the browser, so schema and handler evaluation run in
 * plain Jest with a faked context.
 */
export interface ToolDefinition<TCtx, TInput, TOutput> {
  name: string;
  description: string;
  input: z.ZodType<TInput>;
  output: z.ZodType<TOutput>;
  annotations: ToolAnnotations;
  limits: ToolLimits;
  availability: (ctx: TCtx) => ToolAvailability;
  /** Optional policy step; `denied` is reported as `code: 'denied'`. */
  authorize?: (ctx: TCtx, input: TInput) => ToolAvailability;
  handler: (
    ctx: TCtx,
    input: TInput,
    options: ToolExecutionOptions
  ) => Promise<ToolOutcome<TOutput>> | ToolOutcome<TOutput>;
  examples: ToolExample[];
}

/** Loosest definition type, for lists of heterogeneous tools. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyToolDefinition<TCtx = any> = ToolDefinition<TCtx, any, any>;

/** Privacy-safe lifecycle events: no inputs, outputs or messages. */
export type ToolLifecycleEvent =
  | { type: 'call_start'; tool: string; callId: string }
  | {
      type: 'call_end';
      tool: string;
      callId: string;
      ok: boolean;
      code?: ToolErrorCode;
      effect?: ToolEffect;
      durationMs: number;
    };

export type RegistrationStatus = 'registering' | 'registered' | 'failed' | 'disposed';

/**
 * The live view of one registration. `status` reflects the current state;
 * `dispose()` is idempotent and only ever removes this registration.
 */
export interface RegistrationHandle {
  readonly name: string;
  readonly status: RegistrationStatus;
  /** Set when `status` is `failed`; authored, never a raw stack. */
  readonly error: string | undefined;
  dispose: () => void;
}

export interface RegistrySnapshot {
  /** In registration order. */
  registrations: Array<{ name: string; status: RegistrationStatus }>;
  liveNames: string[];
}

export interface CatalogEntry {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** The `webmcp-evals` `schema.json` shape. */
export interface ToolCatalog {
  tools: CatalogEntry[];
}
