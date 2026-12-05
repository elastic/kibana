/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition } from '@elastic/isomer-sdk';
import type { DrawOptions } from '../drawing';

export interface DrawMessage {
  type: 'draw';
  id: number;
  format: 'html';
  composition: Composition;
  options: DrawOptions;
}

export type DrawRequest = Omit<DrawMessage, 'type' | 'id'>;

export type HostReply =
  | { type: 'ready' }
  | { type: 'failed'; error: string }
  | { type: 'drawn'; id: number; output: string }
  | { type: 'error'; id: number; error: string };
