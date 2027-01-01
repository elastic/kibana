/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs/promises';
import path from 'path';
import { stringify } from 'yaml';
import type { OpenApiDocument } from '../../emulator/schema/types';
import { describeOperation, findOperation, listOperations } from './inspect_spec';
import { loadVendorSpec } from '../../shared/spec/load_vendor_spec';
import type {
  HtmlSourceFormat,
  ManifestSource,
  MarkdownSourceFormat,
  ProtocolFormat,
} from '../../shared/common/manifest';
import {
  isMarkdownFormat,
  isPagedReferenceFormat,
  isProtocolFormat,
  serializeManifest,
} from '../../shared/common/manifest';
import type { VendorApiLog } from '../../shared/common/vendor_api_files';
import { MANIFEST, readManifest, SILENT_LOG } from '../../shared/common/vendor_api_files';
import { applyOverlayToSources, readOverlay } from '../../shared/spec/load_vendor_specs';
import { operationLabel } from '../../shared/common/matched_operation';
import { isRecord } from '../../emulator/schema/schema_walk';

/** Operations listed per source before the list is cut short. */
export const LIST_LIMIT = 200;

export interface InspectVendorApiOptions {
  /** Specs to inspect by source name; without them, the sources in the connector's manifest. */
  readonly sources: Readonly<Record<string, string>>;
  /**
   * Sources that are Markdown or HTML references, by name; GraphQL, MCP and JSON-RPC ones are
   * skipped.
   */
  readonly formats?: Readonly<
    Record<string, MarkdownSourceFormat | HtmlSourceFormat | ProtocolFormat>
  >;
  /** Per Markdown reference, the URL prefixes of the pages to fetch; see `ManifestSource`. */
  readonly pages?: Readonly<Record<string, readonly string[]>>;
  /**
   * A connector's `vendor_api` folder. Its overlay is applied, its manifest sources are used
   * without `sources`, and `sources` it doesn't have yet are added to its manifest.
   */
  readonly directory?: string;
  /** `METHOD /path` or `operationId` of operations to describe; lists operations otherwise. */
  readonly operations: readonly string[];
  /** Case-insensitive pattern the listed operations must match. */
  readonly grep?: string;
  readonly depth?: number;
  readonly fetchText: (url: string) => Promise<string>;
  /** When the document `fetchText` returned for a URL was fetched, if not just now. */
  readonly fetchedAt?: (url: string) => Date | undefined;
  readonly now: () => Date;
  readonly log: VendorApiLog;
}

export interface InspectVendorApiResult {
  readonly output: string;
  /** Whether sources were added to the connector's manifest. */
  readonly manifestUpdated: boolean;
  readonly problems: readonly string[];
}

const titleOf = ({ info }: OpenApiDocument): string => {
  const { title, version } = isRecord(info) ? info : {};
  return [title, version].filter((part) => typeof part === 'string').join(' ');
};

interface CapturedReplacement {
  readonly name: string;
  readonly known: ManifestSource;
  /** The URL inspected in place of the captured one. */
  readonly url: string;
  /** What that URL turned out to be. */
  readonly format: ManifestSource['format'];
  /** The `--pages` it was inspected with. */
  readonly pages: readonly string[] | undefined;
}

/**
 * How to record a captured source from the URL inspected in its place: capture it again from
 * there, or, if the vendor now serves it publicly, record it as an ordinary source. Either way,
 * the manifest first loses the fields a source of the new kind doesn't have.
 */
const describeCapturedReplacement = ({
  name,
  known,
  url,
  format,
  pages,
}: CapturedReplacement): string => {
  const recordFlags = [
    `--source ${name}=${url}`,
    // `--format` can't name openapi, which is what a source without a format is.
    ...(isPagedReferenceFormat(format) ? [`--format ${name}=${format}`] : []),
    ...(pages ?? []).map((prefix) => `--pages ${name}=${prefix}`),
  ].join(' ');
  // Recording validates the manifest before --format applies, so a GraphQL, MCP or JSON-RPC
  // source's format changes with the endpoints and tools it loses. A Markdown reference's only has
  // to change when the replacement isn't one, as --format names Markdown, and recording tells
  // OpenAPI from Swagger by itself.
  const declaresOtherKind =
    isProtocolFormat(known.format) ||
    (isPagedReferenceFormat(known.format) && !isPagedReferenceFormat(format));
  const edits = [
    ...(declaresOtherKind ? [`set "format" to "${format}"`] : []),
    // Recording applies the manifest's pages when no --pages is given, and only to a Markdown
    // reference, so they stay only for a Markdown replacement inspected with --pages of its own.
    ...(known.pages !== undefined && (!isPagedReferenceFormat(format) || pages === undefined)
      ? ['remove "pages"']
      : []),
    // Only GraphQL, MCP and JSON-RPC sources have these, and --inspect only reads the other kinds.
    ...(known.endpoints !== undefined ? ['remove "endpoints"'] : []),
    ...(known.tools !== undefined ? ['remove "tools"'] : []),
  ];
  return [
    `${name} is captured from ${known.url} in ${MANIFEST}.`,
    ...(edits.length > 0
      ? [`${url} is ${format}, so first edit ${name} in ${MANIFEST}: ${edits.join(', ')}.`]
      : []),
    // A Markdown reference is read from an index and the pages it links to, so it can't be
    // captured from one document.
    isPagedReferenceFormat(format)
      ? `A ${isMarkdownFormat(format) ? 'Markdown' : 'Tenable.sc, Qualys or Microsoft Learn'} reference can't be captured, so it is public: remove "captured" from ${name} too, or drift checks skip it, and record with ${recordFlags}.`
      : `If ${url} also needs credentials, capture it from there: record with ${recordFlags} --capture ${name}=<file>. If it is public, also remove "captured" from ${name}, or drift checks skip it, and record with ${recordFlags}.`,
  ].join(' ');
};

/**
 * Shows what vendor specs offer before a connector is written against them: the operations
 * they list, or for chosen operations everything an action needs to call one. Specs are
 * loaded the way recording loads them, with the connector's overlay applied. New sources are
 * added to the connector's manifest, so recording later needs no `--source`.
 */
export const inspectVendorApi = async ({
  sources: sourceFlags,
  formats: formatFlags = {},
  pages: pageFlags = {},
  directory,
  operations,
  grep,
  depth,
  fetchText,
  fetchedAt,
  now,
  log,
}: InspectVendorApiOptions): Promise<InspectVendorApiResult> => {
  const manifest = directory ? await readManifest(directory) : undefined;
  const overlay = directory ? await readOverlay(directory) : undefined;
  const urls =
    Object.keys(sourceFlags).length > 0 || manifest === undefined
      ? sourceFlags
      : Object.fromEntries(Object.entries(manifest.sources).map(([name, { url }]) => [name, url]));
  if (Object.keys(urls).length === 0) {
    throw new Error('pass the specs to inspect with --source, or a --connector with a manifest');
  }
  for (const name of [...Object.keys(formatFlags), ...Object.keys(pageFlags)]) {
    if (!(name in urls)) {
      throw new Error(`--format and --pages name a source, but there is no source "${name}"`);
    }
  }

  const problems: string[] = [];
  const loaded: Record<string, OpenApiDocument> = {};
  const added: Record<string, ManifestSource> = {};
  for (const [name, url] of Object.entries(urls)) {
    const known = manifest?.sources[name];
    // A captured source's format and pages describe the document that was captured, not one given
    // in its place, which may be another kind of document.
    const describes = known !== undefined && !(known.captured && known.url !== url);
    const declaredFormat = formatFlags[name] ?? (describes ? known?.format : undefined);
    if (isProtocolFormat(declaredFormat)) {
      log.warning(
        `Skipping ${name}: --inspect reads OpenAPI operations, and it is ${declaredFormat}`
      );
      continue;
    }
    // Only the captured URL is one the vendor wouldn't serve; one given in its place is inspected.
    if (known?.captured && known.url === url) {
      log.warning(
        `Skipping ${name}: it is captured, so the vendor would not serve it to a plain fetch. ` +
          'Its snapshot has only the operations the connector calls.'
      );
      continue;
    }
    const pages = pageFlags[name] ?? (describes ? known?.pages : undefined);
    if (!isPagedReferenceFormat(declaredFormat) && pages !== undefined) {
      throw new Error(
        `${name}: --pages only applies to Markdown, Tenable.sc, Qualys and Microsoft Learn references; pass --format`
      );
    }
    log.info(`Loading ${name} from ${url}`);
    const { format, apiVersion, document } = await loadVendorSpec(url, fetchText, {
      format: declaredFormat,
      pages,
    });
    loaded[name] = document;
    if (known && known.url !== url) {
      problems.push(
        known.captured
          ? describeCapturedReplacement({ name, known, url, format, pages })
          : `${name} is ${known.url} in ${MANIFEST}; to move it, record with --source ${name}=${url}`
      );
    } else if (directory && !known) {
      added[name] = {
        format,
        url,
        ...(pages === undefined ? {} : { pages: [...pages] }),
        ...(apiVersion === undefined ? {} : { apiVersion }),
        fetchedAt: (fetchedAt?.(url) ?? now()).toISOString(),
      };
    }
  }
  // An overlay action may target a source that --source left out, or one given another URL than
  // the manifest's, so it only counts as stale when every source is loaded from its own URL.
  const loadsEverySource = Object.entries(manifest?.sources ?? {}).every(
    ([name, { url }]) => name in loaded && urls[name] === url
  );
  const documents = applyOverlayToSources(loaded, overlay, loadsEverySource ? log : SILENT_LOG);
  const manifestUpdated = directory !== undefined && Object.keys(added).length > 0;
  if (directory && manifestUpdated) {
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(
      path.join(directory, MANIFEST),
      serializeManifest({
        ...manifest,
        sources: { ...manifest?.sources, ...added },
        operations: manifest?.operations ?? {},
      })
    );
  }

  const sections: string[] = [];
  if (operations.length > 0) {
    for (const query of operations) {
      const found = Object.entries(documents).flatMap(([source, document]) => {
        const match = findOperation(document, query);
        const description = match && describeOperation(document, match, { depth });
        return description ? [{ source, ...description }] : [];
      });
      if (found.length === 0) {
        problems.push(
          `${query} matches no operation of ${Object.keys(documents).join(
            ', '
          )}; list them with --grep`
        );
      }
      sections.push(...found.map((description) => stringify(description, { lineWidth: 0 })));
    }
    return { output: sections.join('---\n'), manifestUpdated, problems };
  }

  const pattern = grep === undefined ? undefined : new RegExp(grep, 'i');
  for (const [source, document] of Object.entries(documents)) {
    const listed = listOperations(document).filter(
      ({ method, path: operationPath, operationId = '', summary = '' }) =>
        !pattern ||
        pattern.test(`${operationLabel({ method, path: operationPath })} ${operationId} ${summary}`)
    );
    const lines = listed
      .slice(0, LIST_LIMIT)
      .map(
        ({ method, path: operationPath, operationId, summary, deprecated }) =>
          `  ${method.toUpperCase().padEnd(7)} ${operationPath}${
            operationId ? `  ${operationId}` : ''
          }${summary ? `  ${summary}` : ''}${deprecated ? '  (deprecated)' : ''}`
      );
    const more =
      listed.length > LIST_LIMIT
        ? [`  … ${listed.length - LIST_LIMIT} more; narrow the list with --grep`]
        : [];
    sections.push(
      [`${source}: ${titleOf(document)}, ${listed.length} operation(s)`, ...lines, ...more].join(
        '\n'
      )
    );
  }
  return { output: sections.join('\n\n'), manifestUpdated, problems };
};
