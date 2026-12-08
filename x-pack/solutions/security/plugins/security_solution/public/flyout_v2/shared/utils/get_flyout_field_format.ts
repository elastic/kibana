/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataView } from '@kbn/data-views-plugin/public';
import type { FieldFormat } from '@kbn/field-formats-plugin/common';
import { FIELD_FORMAT_IDS } from '@kbn/field-formats-plugin/common';
import { isFlyoutLinkField } from './link_utils';

/**
 * ECS fields whose plain URL formatter of link type renders as a flyout link, with an http or https check.
 */
export const TRUSTED_LINK_FIELDS: ReadonlySet<string> = new Set(['event.url', 'event.reference']);

const BUILT_IN_FORMAT_IDS: ReadonlySet<string> = new Set(Object.values(FIELD_FORMAT_IDS));

/**
 * Built-in formatters that are not supported for the flyout.
 * Formatters registered outside of the built-in ones are blocked as well, since they can render custom code.
 */
const BLOCKED_FORMAT_IDS: ReadonlySet<string> = new Set([
  FIELD_FORMAT_IDS._SOURCE,
  FIELD_FORMAT_IDS.CUSTOM,
]);

const URL_TYPE_IMAGE = 'img';
const URL_TYPE_LINK = 'a';

/**
 * Base64 data URIs of raster image types render as a size-capped thumbnail.
 * Other URL image templates render the same as in Discover.
 */
const IMAGE_TEMPLATE_REGEX =
  /^data:image\/(png|jpeg|gif|webp);base64,\{\{\s*(value|rawValue)\s*\}\}$/;

export type ImageMimeType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

export type FlyoutFieldFormat =
  | { kind: 'trustedLink' }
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
 * URL formatters are ignored on fields that open a flyout, so their link stays the only link.
 * Callers that know whether the field renders a flyout link (rule id, scope) should pass opensFlyout.
 */
export const getFlyoutFieldFormat = (
  dataView: DataView | undefined,
  fieldName: string,
  opensFlyout: boolean = isFlyoutLinkField(fieldName)
): FlyoutFieldFormat | undefined => {
  const formatter = getExplicitFormatter(dataView, fieldName);
  const formatId = formatter?.type?.id;
  if (!formatter || !formatId) {
    return undefined;
  }

  if (formatId === FIELD_FORMAT_IDS.URL) {
    if (opensFlyout) {
      return undefined;
    }
    const urlType = formatter.param('type');
    const imageTemplateMatch =
      urlType === URL_TYPE_IMAGE
        ? IMAGE_TEMPLATE_REGEX.exec(formatter.param('urlTemplate') ?? '')
        : null;
    if (imageTemplateMatch) {
      return { kind: 'image', mimeType: `image/${imageTemplateMatch[1]}` as ImageMimeType };
    }
    const isPlainLink =
      urlType === URL_TYPE_LINK &&
      !formatter.param('urlTemplate') &&
      !formatter.param('labelTemplate');
    if (TRUSTED_LINK_FIELDS.has(fieldName) && isPlainLink) {
      return { kind: 'trustedLink' };
    }
  }

  return BUILT_IN_FORMAT_IDS.has(formatId) && !BLOCKED_FORMAT_IDS.has(formatId)
    ? { kind: 'text', formatter }
    : { kind: 'blocked', formatId };
};
