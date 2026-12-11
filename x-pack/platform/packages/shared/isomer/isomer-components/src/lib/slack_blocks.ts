/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SlackBlock, SlackRichTextBlockElement } from '@elastic/isomer-sdk/slack';

// The SDK exports only the `SlackBlock` union; these name the members this pack renders.
// TODO(elastic/isomer#522): use the SDK's utility types once they ship.

/** The {@link SlackBlock} whose `type` is `TType`. */
export type SlackBlockOf<TType extends SlackBlock['type']> = Extract<SlackBlock, { type: TType }>;

export type SlackActionsBlock = SlackBlockOf<'actions'>;
export type SlackContextBlock = SlackBlockOf<'context'>;
export type SlackImageBlock = SlackBlockOf<'image'>;
export type SlackRichTextBlock = SlackBlockOf<'rich_text'>;
export type SlackSectionBlock = SlackBlockOf<'section'>;
export type SlackTableBlock = SlackBlockOf<'table'>;

export type SlackButtonElement = Extract<SlackActionsBlock['elements'][number], { type: 'button' }>;

export type SlackRichTextPreformatted = Extract<
  SlackRichTextBlockElement,
  { type: 'rich_text_preformatted' }
>;
