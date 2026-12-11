/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReplayMarkerKindStyle, ReplayMarkerStyles } from '../types';

/**
 * How annotation markers look unless the host styles the kind itself: a flag above the seekbar, so
 * they stand apart from the clicks and errors below it.
 */
export const DEFAULT_ANNOTATION_STYLE: ReplayMarkerKindStyle = {
  placement: 'above',
  icon: 'flag',
  size: 's',
};

/** The host's styles over the player's defaults for the kinds it styles itself. */
export const withDefaultMarkerStyles = (
  styles: ReplayMarkerStyles | undefined
): ReplayMarkerStyles => ({ annotation: DEFAULT_ANNOTATION_STYLE, ...styles });
