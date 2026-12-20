/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** How many names of a list a cell shows to begin with; the refresh PR may show more. */
export const DEFAULT_NAMES_SHOWN = 10;

export const MAX_VARIANTS_NAMED = 3;

export type Sign = '-' | '+' | '!';

export const SIGNS: readonly Sign[] = ['-', '+', '!'];

export const SIGN_WORDS: Readonly<Record<Sign, string>> = {
  '-': 'removed',
  '+': 'added',
  '!': 'changed',
};

// The places a change can be in, in the order they are shown.
export const AREAS = [
  'Response',
  'Request',
  'Schemas',
  'Auth scopes',
  'Error responses',
  'Other',
] as const;

export type Area = (typeof AREAS)[number];

export interface Entry {
  readonly area: Area;
  readonly sign: Sign;
  /** The field, scope or schema the line is about. */
  readonly name: string;
  readonly type?: string;
  /** What the type was before, for a field that changed. */
  readonly typeBefore?: string;
  /** What changed about it, shown in brackets; a field with several changes shows them all. */
  readonly details: readonly string[];
  /** Discriminator keys the field gained or lost: more concrete types it can have. */
  readonly keys?: {
    readonly sign: '+' | '-';
    readonly names: readonly string[];
    readonly base: string;
  };
}
