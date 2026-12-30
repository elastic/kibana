/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../../../emulator/schema/types';
import type { AglioReferenceFormat } from './aglio/convert_aglio_reference';
import {
  AGLIO_REFERENCE_FORMATS,
  convertAglioReference,
  isAglioReferenceFormat,
} from './aglio/convert_aglio_reference';
import type { DuoReferenceFormat } from './duo/convert_duo_reference';
import {
  convertDuoReference,
  DUO_REFERENCE_FORMATS,
  isDuoReferenceFormat,
} from './duo/convert_duo_reference';
import type { Raml2HtmlReferenceFormat } from './raml2html/convert_raml2html_reference';
import {
  convertRaml2HtmlReference,
  isRaml2HtmlReferenceFormat,
  RAML2HTML_REFERENCE_FORMATS,
} from './raml2html/convert_raml2html_reference';
import type { ServiceNowReferenceFormat } from './servicenow/convert_servicenow_reference';
import {
  convertServiceNowReference,
  isServiceNowReferenceFormat,
  SERVICENOW_REFERENCE_FORMATS,
} from './servicenow/convert_servicenow_reference';
import type { SlateReferenceFormat } from './slate/convert_slate_reference';
import { convertSlateReference, SLATE_REFERENCE_FORMATS } from './slate/convert_slate_reference';

export type HtmlReferenceFormat =
  | AglioReferenceFormat
  | DuoReferenceFormat
  | Raml2HtmlReferenceFormat
  | ServiceNowReferenceFormat
  | SlateReferenceFormat;

export const HTML_REFERENCE_FORMATS: readonly HtmlReferenceFormat[] = [
  ...AGLIO_REFERENCE_FORMATS,
  ...DUO_REFERENCE_FORMATS,
  ...RAML2HTML_REFERENCE_FORMATS,
  ...SERVICENOW_REFERENCE_FORMATS,
  ...SLATE_REFERENCE_FORMATS,
];

export const isHtmlReferenceFormat = (format: string): format is HtmlReferenceFormat =>
  (HTML_REFERENCE_FORMATS as readonly string[]).includes(format);

export interface HtmlReferenceOptions {
  readonly format: HtmlReferenceFormat;
  /** The reference page, as the vendor serves it. */
  readonly html: string;
  /** `info.version`, for pages that state none. */
  readonly version?: string;
}

/**
 * Converts an API reference published as one static HTML page to an OpenAPI document, with the
 * converter for the generator that rendered it (Aglio, raml2html or Slate) or for the vendor that
 * wrote it by hand (Duo, ServiceNow).
 */
export const convertHtmlReference = ({
  format,
  html,
  version,
}: HtmlReferenceOptions): OpenApiDocument => {
  if (isAglioReferenceFormat(format)) {
    return convertAglioReference({ format, html, version });
  }
  if (isDuoReferenceFormat(format)) {
    return convertDuoReference({ format, html, version });
  }
  if (isRaml2HtmlReferenceFormat(format)) {
    return convertRaml2HtmlReference({ format, html });
  }
  if (isServiceNowReferenceFormat(format)) {
    return convertServiceNowReference({ format, html, version });
  }
  return convertSlateReference({ format, html, version });
};
