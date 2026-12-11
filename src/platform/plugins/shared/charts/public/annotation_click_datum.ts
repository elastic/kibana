/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** An annotation as a click on it reports it, and as an annotation tooltip renderer receives it. */
export interface AnnotationClickDatum {
  id: string;
  type: 'point' | 'range';
  time: string;
  endTime?: string;
  label?: string;
  isGrouped?: boolean;
  /** Icon and colour the chart draws the annotation with. */
  icon?: string;
  color?: string;
  /** ID of the Lens layer the annotation belongs to. */
  layerId?: string;
  /** ID of the library annotation group backing that layer, when there is one. */
  groupId?: string;
  /** Query-driven extra fields (keys are the source field names, without a `field:` prefix). */
  extras?: Record<string, unknown>;
  /** Rows of the same bucket the query left out, as the chart's hover counts them. */
  skippedCount?: number;
}
