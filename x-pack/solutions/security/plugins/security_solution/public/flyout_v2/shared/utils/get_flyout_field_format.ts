/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataView } from '@kbn/data-views-plugin/public';
import type { FieldFormat } from '@kbn/field-formats-plugin/common';
import { FIELD_FORMAT_IDS } from '@kbn/field-formats-plugin/common';

/**
 * ECS fields whose URL formatter of link type renders as a safe link, before the link safety controls exist.
 */
export const TRUSTED_LINK_FIELDS: ReadonlySet<string> = new Set(['event.url', 'event.reference']);

const BUILT_IN_FORMAT_IDS: ReadonlySet<string> = new Set(Object.values(FIELD_FORMAT_IDS));

/**
 * Built-in formatters that are not supported or still need a design decision for the flyout.
 * Formatters registered outside of the built-in ones are blocked as well, since they can render custom code.
 */
const BLOCKED_FORMAT_IDS: ReadonlySet<string> = new Set([
  FIELD_FORMAT_IDS._SOURCE,
  FIELD_FORMAT_IDS.COLOR,
  FIELD_FORMAT_IDS.CUSTOM,
  FIELD_FORMAT_IDS.GEO_POINT,
  FIELD_FORMAT_IDS.HISTOGRAM,
  FIELD_FORMAT_IDS.IP,
]);

const BASE64_TRANSFORM = 'base64';
const URL_TYPE_IMAGE = 'img';
const URL_TYPE_LINK = 'a';

/**
 * Only base64 data URIs of raster image types are rendered, so no external resource is fetched
 * and no scriptable content (such as SVG) is displayed.
 */
const IMAGE_TEMPLATE_REGEX =
  /^data:image\/(png|jpeg|gif|webp);base64,\{\{\s*(value|rawValue)\s*\}\}$/;

export type ImageMimeType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

export type FlyoutFieldFormat =
  | { kind: 'link' }
  | { kind: 'text'; formatter: FieldFormat }
  | { kind: 'image'; mimeType: ImageMimeType }
  | { kind: 'blocked'; formatId: string };

/**
 * Returns the raw (not stringified) value at the given index, so formatters receive numbers, dates, etc.
 * Falls back to the string value when the raw and string values don't line up.
 */
export const getRawFieldValue = (
  flattened: Record<string, unknown>,
  fieldName: string,
  index: number,
  stringValues: readonly string[]
): unknown => {
  const raw = flattened[fieldName];
  const rawValues = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  return rawValues.length === stringValues.length ? rawValues[index] : stringValues[index];
};

/**
 * A saved formatter whose type is no longer registered throws, so it is treated as no formatter.
 */
const getExplicitFormatter = (
  dataView: DataView | undefined,
  fieldName: string
): FieldFormat | undefined => {
  try {
    return dataView?.getFormatterForFieldNoDefault(fieldName);
  } catch {
    return undefined;
  }
};

/**
 * Returns how the flyout renders a field value, based on the explicit formatter set on the data view.
 * Returns undefined when the field has no explicit formatter, so the existing rendering applies.
 */
export const getFlyoutFieldFormat = (
  dataView: DataView | undefined,
  fieldName: string
): FlyoutFieldFormat | undefined => {
  const formatter = getExplicitFormatter(dataView, fieldName);
  const formatId = formatter?.type?.id;
  if (!formatter || !formatId) {
    return undefined;
  }

  if (formatId === FIELD_FORMAT_IDS.URL) {
    const urlType = formatter.param('type');
    if (urlType === URL_TYPE_IMAGE) {
      const imageTemplateMatch = IMAGE_TEMPLATE_REGEX.exec(formatter.param('urlTemplate') ?? '');
      return imageTemplateMatch
        ? { kind: 'image', mimeType: `image/${imageTemplateMatch[1]}` as ImageMimeType }
        : { kind: 'blocked', formatId };
    }
    const isPlainLink =
      urlType === URL_TYPE_LINK &&
      !formatter.param('urlTemplate') &&
      !formatter.param('labelTemplate');
    return TRUSTED_LINK_FIELDS.has(fieldName) && isPlainLink
      ? { kind: 'link' }
      : { kind: 'blocked', formatId };
  }

  if (formatId === FIELD_FORMAT_IDS.STRING && formatter.param('transform') === BASE64_TRANSFORM) {
    return { kind: 'blocked', formatId };
  }

  return BUILT_IN_FORMAT_IDS.has(formatId) && !BLOCKED_FORMAT_IDS.has(formatId)
    ? { kind: 'text', formatter }
    : { kind: 'blocked', formatId };
};
