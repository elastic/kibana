/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../../emulator/schema/types';
import { convertDiscovery, isDiscoveryDocument } from '../convert/discovery/convert_discovery';
import { convertHtmlReference } from '../convert/html/convert_html_reference';
import { convertSmithy } from '../convert/smithy/convert_smithy';
import { isSmithyModel } from '../convert/smithy/smithy_model';
import { convertSwagger2 } from '../convert/swagger2/convert_swagger2';
import { bundleSpec } from './bundle_spec';
import { loadCheckPointDocgen } from './load_checkpoint_docgen';
import { loadMarkdownReference } from './load_markdown_reference';
import { loadQualysReference } from './load_qualys_reference';
import { loadTenableScReference } from './load_tenable_sc_reference';
import type { ManifestSource } from '../common/manifest';
import { isHtmlFormat, isMarkdownFormat, isMultiPageHtmlFormat } from '../common/manifest';
import { parseSpecText } from './parse_spec_text';
import { isRecord } from '../../emulator/schema/schema_walk';

export interface LoadedVendorSpec {
  /** The format the vendor publishes. */
  readonly format: ManifestSource['format'];
  /** The spec's `info.version`; Markdown references have none. */
  readonly apiVersion?: string;
  /** The spec as one OpenAPI 3.x document, with external `$ref`s bundled in. */
  readonly document: OpenApiDocument;
}

/** What can't be told from the document: a Markdown reference's template and pages to fetch. */
export interface VendorSpecSource {
  readonly format?: ManifestSource['format'];
  readonly pages?: readonly string[];
}

const apiVersionOf = ({ info }: OpenApiDocument): { apiVersion?: string } => {
  const version = isRecord(info) ? info.version : undefined;
  return typeof version === 'string' ? { apiVersion: version } : {};
};

/** The version in the page's file name (`…_v6.16.0.html`), not elsewhere in its URL. */
const htmlVersionOf = (url: string): string | undefined => {
  const { pathname } = new URL(url);
  const fileName = pathname.slice(pathname.lastIndexOf('/') + 1);
  return /[_-]v(\d+(?:\.\d+)+)/.exec(fileName)?.[1];
};

/**
 * Fetches a vendor spec and turns it into one OpenAPI 3.x document: Google Discovery, Smithy,
 * Swagger 2.0, Markdown and HTML references are converted, external `$ref`s are bundled.
 */
export const loadVendorSpec = async (
  url: string,
  fetchText: (url: string) => Promise<string>,
  { format: declaredFormat, pages }: VendorSpecSource = {}
): Promise<LoadedVendorSpec> => {
  if (isMarkdownFormat(declaredFormat)) {
    return {
      format: declaredFormat,
      document: await loadMarkdownReference({ format: declaredFormat, url, pages, fetchText }),
    };
  }
  if (isMultiPageHtmlFormat(declaredFormat)) {
    return {
      format: declaredFormat,
      document:
        declaredFormat === 'qualys-reference-html'
          ? await loadQualysReference({ url, pages, fetchText })
          : await loadTenableScReference({ url, pages, fetchText }),
    };
  }
  if (declaredFormat === 'checkpoint-docgen') {
    const document = await loadCheckPointDocgen({ url, fetchText });
    return { format: declaredFormat, ...apiVersionOf(document), document };
  }
  if (isHtmlFormat(declaredFormat)) {
    // Vendors that version their page put the version in the file's name (`…_v6.16.0.html`).
    const apiVersion = htmlVersionOf(url);
    return {
      format: declaredFormat,
      ...(apiVersion ? { apiVersion } : {}),
      document: convertHtmlReference({
        format: declaredFormat,
        html: await fetchText(url),
        version: apiVersion,
      }),
    };
  }
  const parsed = parseSpecText(await fetchText(url)) as OpenApiDocument;
  // Discovery `$ref`s are schema names, and Smithy's are shape targets, which bundling would take
  // for relative URLs.
  const discovery = isDiscoveryDocument(parsed);
  const smithy = isSmithyModel(parsed);
  const document = discovery ? convertDiscovery(parsed) : smithy ? convertSmithy(parsed) : parsed;
  const load = async (documentUrl: string) => parseSpecText(await fetchText(documentUrl));
  const bundled = await bundleSpec(document, { url, load });
  if (discovery || smithy) {
    return {
      format: discovery ? 'discovery' : 'smithy',
      ...apiVersionOf(bundled),
      document: bundled,
    };
  }
  return bundled.swagger === '2.0'
    ? { format: 'swagger', ...apiVersionOf(bundled), document: convertSwagger2(bundled) }
    : { format: 'openapi', ...apiVersionOf(bundled), document: bundled };
};
