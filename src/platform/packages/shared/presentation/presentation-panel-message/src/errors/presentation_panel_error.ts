/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PanelMessageProps } from '../panel_message';

const PRESENTATION_PANEL_ERROR_BRAND = Symbol.for('kbn.presentationPanelError');

/**
 * Escape hatch for an embeddable that needs its own panel message
 *
 * NOTE: Preference is throwing an error that the mapper renders, such as `MissingDataSourceError`;
 * use this only when the message depends on something the shared mappers cannot know
 */
export class PresentationPanelError extends Error {
  public readonly [PRESENTATION_PANEL_ERROR_BRAND] = true;
  public readonly panelMessage: PanelMessageProps;

  /** Pass the original error as `cause` so the panel can still offer "View details". */
  constructor(panelMessage: PanelMessageProps, options?: { readonly cause?: unknown }) {
    super(panelMessage.title, options);
    this.name = 'PresentationPanelError';
    this.panelMessage = panelMessage;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Checks a brand instead of `instanceof`, so it still matches when the package is loaded twice */
export const isPresentationPanelError = (error: unknown): error is PresentationPanelError =>
  typeof error === 'object' && error !== null && PRESENTATION_PANEL_ERROR_BRAND in error;
