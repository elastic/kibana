/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';

/** Metadata and availability for a `/name` slash command shown in the composer menu. */
export interface SlashCommandDescriptor {
  readonly name: string;
  readonly description: string;
  readonly iconType: IconType;
  readonly unavailableReason?: string;
}

/** A command typed as `/name args` in the composer and run in the browser instead of being sent. */
export interface SlashCommand extends SlashCommandDescriptor {
  readonly run: (args: string) => Promise<void>;
}
