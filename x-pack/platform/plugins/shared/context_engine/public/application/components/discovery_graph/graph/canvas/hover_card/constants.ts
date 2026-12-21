/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The pointer must rest on a shape this long before its card opens, so sweeping across the graph doesn't flash cards. */
export const HOVER_DELAY_MS = 300;

/** Narrowest the card gets, so a short label doesn't leave a sliver. */
export const CARD_MIN_WIDTH_PX = 240;

/** Widest the card gets; longer text wraps. */
export const CARD_MAX_WIDTH_PX = 320;

/** Gap kept between the card and the viewport edge when it is shifted or flipped to fit. */
export const VIEWPORT_MARGIN_PX = 8;

/** Gap between the hovered shape and the card. */
export const ANCHOR_OFFSET_PX = 12;

/** How many documents a type card lists before the "+N more" footer. */
export const TYPE_CARD_SAMPLE_SIZE = 4;
