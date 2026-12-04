/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SlackBlock, SlackRichTextBlockElement } from '@elastic/isomer-sdk/slack';

/** The {@link SlackBlock} whose `type` is `TType`. */
export type SlackBlockOf<TType extends SlackBlock['type']> = Extract<SlackBlock, { type: TType }>;

export type SlackButtonElement = Extract<
  SlackBlockOf<'actions'>['elements'][number],
  { type: 'button' }
>;

export type SlackRichTextPreformatted = Extract<
  SlackRichTextBlockElement,
  { type: 'rich_text_preformatted' }
>;
