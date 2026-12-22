/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { QueryStep } from '@kbn/esql-utils';

/** What the user did to open a preview. */
export type StepPreviewTrigger = 'gutter_button' | 'shortcut' | 'no_results';

/** A request to preview the rows of an ES|QL query after one of its steps. */
export interface StepPreviewRequest {
  /** The whole query, as it was when the preview was asked for. */
  query: string;
  /** All the top-level commands of the query. The last one is the query itself, so it has no preview. */
  steps: QueryStep[];
  /** The step to preview, as an index into `steps`. */
  activeIndex: number;
}

/** What an editor needs from the application that shows the previews. */
export interface StepPreviewHost {
  /** Called when the user asks to preview a step. The application runs it and shows the rows. */
  onPreview: (request: StepPreviewRequest) => void;
  /** The step that is previewed now, so the editor can highlight it. */
  active?: { query: string; index: number };
}
