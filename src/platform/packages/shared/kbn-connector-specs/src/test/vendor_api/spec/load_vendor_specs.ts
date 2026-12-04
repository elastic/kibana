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
import type {
  GraphQLSpec,
  McpSpec,
  OpenApiDocument,
  OverlayDocument,
  PaginatedOperation,
} from '@kbn/connector-emulate';
import { applyOverlay } from '@kbn/connector-emulate';
import { loadVendorSpec } from './load_vendor_spec';
import type { ManifestSource, VendorApiManifest } from '../common/manifest';
import { isNamedCall, isProtocolFormat, parseManifest } from '../common/manifest';
import { parseSpecText } from './parse_spec_text';
import { loadProtocolSpec, parseProtocolSnapshot } from './protocol_sources';

export const MANIFEST = 'manifest.json';
export const FIXTURES = 'fixtures.json';
export const OVERLAY = 'overlay.yaml';

const SNAPSHOT_EXTENSIONS: Partial<Record<ManifestSource['format'], string>> = {
  graphql: 'graphql',
  mcp: 'mcp.json',
};

export const snapshotFile = (source: string, format?: ManifestSource['format']) =>
  path.join('snapshots', `${source}.${(format && SNAPSHOT_EXTENSIONS[format]) ?? 'openapi.json'}`);

export interface VendorApiLog {
  readonly info: (message: string) => void;
  readonly warning: (message: string) => void;
}

export const SILENT_LOG: VendorApiLog = { info: () => {}, warning: () => {} };

/** Reads a file that may not exist yet. */
export const readOptional = async (file: string): Promise<string | undefined> => {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
};

/**
 * Applies the overlay to every source; an action only needs to match in one of them.
 * Pass `SILENT_LOG` unless `raw` holds every source as fetched from the vendor: a snapshot only has
 * the operations the connector calls, so an action matching nothing there may still be needed.
 */
export const applyOverlayToSources = (
  raw: Readonly<Record<string, OpenApiDocument>>,
  overlay: OverlayDocument | undefined,
  log: VendorApiLog
): Record<string, OpenApiDocument> => {
  const { specs, unmatchedActions } = applyOverlayWithFindings(raw, overlay);
  for (const index of unmatchedActions) {
    log.warning(
      `${OVERLAY} action ${index} matches nothing in any source; the vendor may have fixed it`
    );
  }
  return specs;
};

/**
 * Applies the overlay to every source, and lists the (zero-based) indexes of the overlay actions
 * that match nothing in any of them.
 */
export const applyOverlayWithFindings = (
  raw: Readonly<Record<string, OpenApiDocument>>,
  overlay: OverlayDocument | undefined
): { specs: Record<string, OpenApiDocument>; unmatchedActions: number[] } => {
  const specs: Record<string, OpenApiDocument> = {};
  const matched = new Set<number>();
  for (const [name, document] of Object.entries(raw)) {
    const result = overlay ? applyOverlay(document, overlay) : { document, findings: [] };
    specs[name] = result.document;
    const missed = new Set(
      result.findings.filter(({ problem }) => problem === 'no-match').map(({ index }) => index)
    );
    overlay?.actions.forEach((_, index) => !missed.has(index) && matched.add(index));
  }
  const unmatchedActions = (overlay?.actions ?? []).flatMap((_, index) =>
    matched.has(index) ? [] : [index]
  );
  return { specs, unmatchedActions };
};

/** The manifest's pagination entries, once per operation, as the contract mock takes them. */
export const toMockPagination = (manifest: VendorApiManifest): PaginatedOperation[] => {
  const byOperation = new Map<string, PaginatedOperation>();
  for (const call of Object.values(manifest.operations).flat()) {
    if (isNamedCall(call)) {
      continue;
    }
    const { source, method, path: operationPath, pagination } = call;
    if (pagination && pagination !== 'none') {
      byOperation.set(`${source} ${method} ${operationPath}`, {
        operation: { source, method, path: operationPath },
        pagination,
      });
    }
  }
  return [...byOperation.values()];
};

export interface LoadVendorSpecsOptions {
  /** The connector's `vendor_api` folder. */
  readonly directory: string;
  /** Fetches each source's current spec instead of reading the committed snapshot. */
  readonly latest?: boolean;
  readonly fetchText: (url: string) => Promise<string>;
  readonly log: VendorApiLog;
}

export interface VendorSpecs {
  readonly manifest: VendorApiManifest;
  /** Each source's spec, with the overlay applied to the OpenAPI ones. */
  readonly specs: Record<string, OpenApiDocument | GraphQLSpec | McpSpec>;
  readonly pagination: PaginatedOperation[];
}

/** Loads the vendor specs a connector's committed `vendor_api` artifacts describe. */
export const loadVendorSpecs = async ({
  directory,
  latest = false,
  fetchText,
  log,
}: LoadVendorSpecsOptions): Promise<VendorSpecs> => {
  const read = (file: string) => readOptional(path.join(directory, file));
  const manifestText = await read(MANIFEST);
  if (manifestText === undefined) {
    throw new Error(
      `${directory} has no ${MANIFEST}; record it with node scripts/connector_vendor_api`
    );
  }
  const manifest = parseManifest(manifestText);
  const overlayText = await read(OVERLAY);
  const overlay = overlayText ? (parseSpecText(overlayText) as OverlayDocument) : undefined;

  const raw: Record<string, OpenApiDocument> = {};
  const protocols: Record<string, GraphQLSpec | McpSpec> = {};
  // An overlay only applies to the OpenAPI sources, so only they decide whether it can be judged.
  let fetchedEverySource = true;
  for (const [name, source] of Object.entries(manifest.sources)) {
    const { url, format, endpoints = [], tools, captured } = source;
    // A captured source has no latest to fetch: its snapshot is the only copy of it there is.
    const snapshot = latest && !captured ? undefined : await read(snapshotFile(name, format));
    if (captured && snapshot === undefined) {
      // It only answers to credentials, so loading it from its URL would fail with a 401.
      const file = snapshotFile(name, format);
      throw new Error(
        `${name} is captured, but ${file} is missing. Capture it again with ` +
          `node scripts/connector_vendor_api --connector <id> --capture ${name}=<file>.`
      );
    }
    if (isProtocolFormat(format)) {
      if (snapshot === undefined) {
        log.info(`Fetching ${name} from ${url}`);
        protocols[name] = await loadProtocolSpec({ url, fetchText, format, endpoints, tools });
      } else {
        protocols[name] = parseProtocolSnapshot(format, snapshot, endpoints);
      }
    } else if (snapshot === undefined) {
      log.info(`Fetching ${name} from ${url}`);
      raw[name] = (await loadVendorSpec(url, fetchText, source)).document;
    } else {
      raw[name] = JSON.parse(snapshot);
      fetchedEverySource = false;
    }
  }
  return {
    manifest,
    specs: {
      ...applyOverlayToSources(raw, overlay, fetchedEverySource ? log : SILENT_LOG),
      ...protocols,
    },
    pagination: toMockPagination(manifest),
  };
};
