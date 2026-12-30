/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { transparentize } from '@elastic/eui';
import { EDGE_STROKE_ALPHA, EDGE_STROKE_ALPHA_HOVER } from './edge_constants';

/** Edge line color, also used for the edge label border so the two match. */
export const getEdgeStroke = (groupColor: string, isHovered: boolean): string =>
  transparentize(groupColor, isHovered ? EDGE_STROKE_ALPHA_HOVER : EDGE_STROKE_ALPHA);
