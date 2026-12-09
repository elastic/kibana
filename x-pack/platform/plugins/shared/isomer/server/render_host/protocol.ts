/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition } from '@elastic/isomer-sdk';
import type { DrawOptions } from '../drawing';

export interface DrawRequest {
  composition: Composition;
  options: DrawOptions;
}

export interface DrawMessage extends DrawRequest {
  id: number;
}

export type DrawReply =
  | { type: 'drawn'; id: number; output: string }
  | { type: 'error'; id: number; error: string };

export type HostReply = { type: 'ready' } | { type: 'failed'; error: string } | DrawReply;
