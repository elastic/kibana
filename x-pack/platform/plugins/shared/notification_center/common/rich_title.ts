/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Emphasis styles a producer can request. Renderers ignore styles they do not know. */
export const TITLE_SEGMENT_STYLES = ['bold'] as const;

export type TitleSegmentStyle = (typeof TITLE_SEGMENT_STYLES)[number];

/** A run of title text. Unstyled when `style` is absent. */
export interface TitleSegment {
  text: string;
  style?: TitleSegmentStyle;
}

/** Marks a part of a rich title with a style. Use inside the `richTitle` template tag. */
export interface StyledText {
  __styledText: true;
  text: string;
  style: TitleSegmentStyle;
}

export const bold = (text: string): StyledText => ({ __styledText: true, text, style: 'bold' });

const isStyledText = (value: unknown): value is StyledText =>
  typeof value === 'object' && value !== null && (value as StyledText).__styledText === true;

export type TitlePart = string | number | StyledText;

/**
 * Builds a title and its styled segments from ordered parts. Use this when the sentence comes from
 * an i18n message rather than a template literal. `maxLength` truncates the plain title and its
 * segments together, so they still join to the same text.
 */
export const richTitleFromParts = (
  parts: TitlePart[],
  maxLength?: number
): { title: string; title_segments?: TitleSegment[] } => {
  const segments: TitleSegment[] = [];
  let remaining = maxLength ?? Infinity;
  for (const part of parts) {
    const style = isStyledText(part) ? part.style : undefined;
    const text = (isStyledText(part) ? part.text : String(part)).slice(0, remaining);
    remaining -= text.length;
    if (!text) continue;
    const last = segments[segments.length - 1];
    if (last && last.style === style) {
      last.text += text;
    } else {
      segments.push(style ? { text, style } : { text });
    }
  }
  const title = segments.map((segment) => segment.text).join('');
  return segments.some((segment) => segment.style)
    ? { title, title_segments: segments }
    : { title };
};

/**
 * Builds a title and its styled segments together, so they cannot drift apart:
 *
 * ```ts
 * submit({ ...richTitle`assigned you to a security case ${bold(caseName)}`, ... })
 * ```
 *
 * `title` is the plain sentence (used by search, email, aria labels and older clients).
 * `title_segments` is omitted when nothing is styled.
 */
export const richTitle = (
  strings: TemplateStringsArray,
  ...values: TitlePart[]
): { title: string; title_segments?: TitleSegment[] } =>
  richTitleFromParts(strings.flatMap((literal, index) => [literal, values[index] ?? '']));
