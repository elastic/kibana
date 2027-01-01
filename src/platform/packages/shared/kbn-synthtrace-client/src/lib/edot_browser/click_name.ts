/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Where EDOT Browser takes a click's `browser.user_action.name` from. */
export type EdotBrowserClickNameSource = 'attribute' | 'label' | 'text' | 'selector';

export interface EdotBrowserClickName {
  name: string;
  source: EdotBrowserClickNameSource;
}

/** The longest name a developer chose with `data-otel-action`. */
const MAX_EXPLICIT_NAME_LENGTH = 128;

/** The longest label taken from an element. */
const MAX_LABEL_LENGTH = 64;

const bounded = (value: string | undefined): string | undefined => {
  const collapsed = value?.replace(/\s+/g, ' ').trim();
  if (!collapsed) {
    return undefined;
  }
  return collapsed.length > MAX_LABEL_LENGTH
    ? `${collapsed.slice(0, MAX_LABEL_LENGTH - 1)}\u2026`
    : collapsed;
};

/**
 * The name of a click as EDOT Browser gives it: `data-otel-action`, then the element's
 * `aria-label`, its text, its `title`, then the CSS selector. A target with no selector and no
 * name has none.
 */
export const resolveEdotBrowserClickName = ({
  otelAttributes,
  ariaLabel,
  text,
  title,
  cssSelector,
}: {
  /** The element's `data-otel-*` attributes, without the prefix. */
  otelAttributes?: Record<string, string>;
  ariaLabel?: string;
  text?: string;
  title?: string;
  cssSelector?: string;
}): EdotBrowserClickName | undefined => {
  const explicit = otelAttributes?.action?.trim();
  if (explicit) {
    return { name: explicit.slice(0, MAX_EXPLICIT_NAME_LENGTH), source: 'attribute' };
  }
  const label = bounded(ariaLabel);
  if (label) {
    return { name: label, source: 'label' };
  }
  const visibleText = bounded(text);
  if (visibleText) {
    return { name: visibleText, source: 'text' };
  }
  const titleLabel = bounded(title);
  if (titleLabel) {
    return { name: titleLabel, source: 'label' };
  }
  return cssSelector ? { name: cssSelector, source: 'selector' } : undefined;
};
