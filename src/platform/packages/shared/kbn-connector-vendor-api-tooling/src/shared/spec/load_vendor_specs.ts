/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import path from 'path';
import type { ProtocolSpec } from '../../emulator/fetch/protocol_spec';
import type { OpenApiDocument } from '../../emulator/schema/types';
import type { OverlayDocument } from '../../emulator/protocols/openapi/overlay/apply_overlay';
import type { PaginatedOperation } from '../../emulator/engine/pagination_descriptor';
import { applyOverlay } from '../../emulator/protocols/openapi/overlay/apply_overlay';
import { loadVendorSpec } from './load_vendor_spec';
import type { VendorApiManifest } from '../common/manifest';
import { isNamedCall, isProtocolFormat } from '../common/manifest';
import { parseSpecText } from './parse_spec_text';
import type { VendorApiLog } from '../common/vendor_api_files';
import {
  MANIFEST,
  OVERLAY,
  readManifest,
  readOptional,
  SILENT_LOG,
  snapshotFile,
} from '../common/vendor_api_files';
import { loadProtocolSpec, parseProtocolSnapshot } from './protocol_sources';

/** The overlay in a connector's `vendor_api` folder, or `undefined` when it has none. */
export const readOverlay = async (directory: string): Promise<OverlayDocument | undefined> => {
  const text = await readOptional(path.join(directory, OVERLAY));
  return text ? (parseSpecText(text) as OverlayDocument) : undefined;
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

/** The manifest's pagination entries, once per operation, as the contract emulator takes them. */
export const toEmulatorPagination = (manifest: VendorApiManifest): PaginatedOperation[] => {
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
  readonly specs: Record<string, OpenApiDocument | ProtocolSpec>;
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
  const manifest = await readManifest(directory);
  if (manifest === undefined) {
    throw new Error(
      `${directory} has no ${MANIFEST}; record it with node scripts/connector_vendor_api`
    );
  }
  const overlay = await readOverlay(directory);

  const raw: Record<string, OpenApiDocument> = {};
  const protocols: Record<string, ProtocolSpec> = {};
  // An overlay only applies to the OpenAPI sources, so only they decide whether it can be judged.
  let fetchedEverySource = true;
  for (const [name, source] of Object.entries(manifest.sources)) {
    const { url, format, endpoints = [], tools, pages, captured, authenticated } = source;
    // A captured source has no latest to fetch: its snapshot is the only copy of it there is.
    // Nor is an authenticated one's fetched here, as this runs without the vendors' credentials.
    const fetchLatest = latest && !captured && authenticated === undefined;
    const snapshot = fetchLatest ? undefined : await read(snapshotFile(name, format));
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
        protocols[name] = await loadProtocolSpec({
          url,
          fetchText,
          format,
          endpoints,
          tools,
          pages,
        });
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
    pagination: toEmulatorPagination(manifest),
  };
};
