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
import { readFixtures } from '../../shared/common/fixtures';
import { readEventFixtures, webhooksBySource } from '../../shared/common/event_fixtures';
import { findWebhook } from '../../shared/spec/webhooks';
import { preferredOperationsOf, serializeManifest } from '../../shared/common/manifest';
import {
  EVENTS,
  MANIFEST,
  OVERLAY,
  readManifest,
  readOptional,
} from '../../shared/common/vendor_api_files';
import { applyOverlayWithFindings, readOverlay } from '../../shared/spec/load_vendor_specs';
import { recordActions } from './record_actions';
import { defaultSpecLoaders } from '../../shared/spec/spec_loaders';
import type { UpdateVendorApiOptions, UpdateVendorApiResult } from './update_vendor_api_types';
import { classifyFindings, createProblems } from './classify_findings';
import type { SourceFlags } from './vendor_api_sources';
import {
  buildSources,
  loadSources,
  sourceSettingsOf,
  validateSourceFlags,
} from './vendor_api_sources';
import { manifestOperationsOf, reconcileUnmatched } from './manifest_operations';

const listSnapshots = async (directory: string): Promise<string[]> => {
  try {
    return (await fs.readdir(path.join(directory, 'snapshots'))).map((file) =>
      path.join('snapshots', file)
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
};

/** Writes the files that differ and removes snapshots no source has, unless `check`. */
const writeArtifacts = async (
  directory: string,
  files: Readonly<Record<string, string>>,
  check: boolean
): Promise<string[]> => {
  const changed: string[] = [];
  for (const [file, contents] of Object.entries(files)) {
    if ((await readOptional(path.join(directory, file))) !== contents) {
      changed.push(file);
      if (!check) {
        await fs.mkdir(path.dirname(path.join(directory, file)), { recursive: true });
        await fs.writeFile(path.join(directory, file), contents);
      }
    }
  }
  for (const file of await listSnapshots(directory)) {
    if (!(file in files)) {
      changed.push(file);
      if (!check) {
        await fs.rm(path.join(directory, file));
      }
    }
  }
  return changed;
};

/**
 * Regenerates a connector's `vendor_api` artifacts: records its actions against the vendor
 * specs (the full ones with `refresh`, the committed snapshots otherwise), then writes the
 * manifest and the snapshots projected from the raw specs, without the overlay.
 */
export const updateVendorApi = async ({
  connector,
  directory,
  sources: sourceFlags = {},
  formats = {},
  pages = {},
  endpoints = {},
  tools = {},
  captures = {},
  notes = {},
  refresh = false,
  check = false,
  trackFields = false,
  fetchText,
  fetchedAt: fetchedAtOf,
  loaders = defaultSpecLoaders,
  now,
  log,
}: UpdateVendorApiOptions): Promise<UpdateVendorApiResult> => {
  const flags: SourceFlags = {
    sources: sourceFlags,
    formats,
    pages,
    endpoints,
    tools,
    captures,
    notes,
  };
  const read = (file: string) => readOptional(path.join(directory, file));
  const previous = await readManifest(directory);
  const fixtures = await readFixtures(directory);
  const overlay = await readOverlay(directory);
  const events = await readEventFixtures(directory);

  const urls: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(previous?.sources ?? {}).map(([name, { url }]) => [name, url])
    ),
    ...sourceFlags,
  };
  if (Object.keys(urls).length === 0) {
    throw new Error(
      `${connector.metadata.id} has no ${MANIFEST} yet; pass its sources with --source`
    );
  }
  // Naming a source, or how to read one, means fetching it again.
  const fetchAll =
    refresh ||
    [sourceFlags, formats, pages, endpoints, tools].some((flag) => Object.keys(flag).length > 0);
  validateSourceFlags(flags, urls, previous);
  const settings = sourceSettingsOf(flags, urls, previous, fetchText);
  const sources = await loadSources({
    urls,
    previous,
    flags,
    settings,
    fetchAll,
    read,
    loaders,
    log,
  });
  const { raw, protocols, loaded } = sources;

  // An overlay only applies to the OpenAPI sources, which are the ones in `raw`. A GraphQL, MCP or
  // JSON-RPC source, captured or not, has nothing for it to match.
  const fetchedEverySource = Object.keys(raw).every((name) => loaded.has(name));
  const { specs, unmatchedActions } = applyOverlayWithFindings(raw, overlay);
  // A snapshot only has the operations the connector calls, so an overlay action matching
  // nothing there may still be needed.
  const staleOverlayActions = fetchedEverySource ? unmatchedActions : [];
  for (const index of staleOverlayActions) {
    log.warning(
      `${OVERLAY} action ${index} matches nothing in any source; the vendor may have fixed it`
    );
  }

  log.info(
    `Recording ${Object.keys(connector.actions).length} actions of ${connector.metadata.id}`
  );
  const recording = await recordActions({
    connector,
    specs: { ...specs, ...protocols },
    fixtures,
    trackFields,
    // So the latest specs adding a recorded path to another source don't move the actions there.
    preferredOperations: preferredOperationsOf(previous),
    invalidSchemas: 'skip',
  });
  const problems = createProblems();
  const warnings = new Set<string>();
  const violatedOperationsByAction = classifyFindings(recording.findings, problems, warnings);
  const operations = manifestOperationsOf({ recording, previous, specs, problems, warnings });
  for (const { operation, location, message } of recording.invalidOperations) {
    warnings.add(
      `${operation} is left out of the emulator, as its schema in the spec is invalid (${location}): ${message}`
    );
  }
  warnings.forEach((warning) => log.warning(warning));
  const unmatched = reconcileUnmatched({ recording, previous, problems, fetchAll });
  // The webhooks the event fixtures name, which only an OpenAPI source can describe.
  const webhooks = webhooksBySource(events);
  for (const [source, names] of Object.entries(webhooks)) {
    const document = raw[source];
    const missing = document ? names.filter((name) => !findWebhook(document, name)) : names;
    for (const name of missing) {
      problems.add(
        document
          ? `${EVENTS}: ${source} describes no webhook ${name}`
          : `${EVENTS}: webhook ${name} names ${source}, which is no OpenAPI source of ${MANIFEST}`
      );
    }
  }

  const { files, sources: manifestSources } = await buildSources({
    urls,
    previous,
    flags,
    settings,
    sources,
    recording,
    webhooks,
    overlay,
    read,
    fetchedAtOf,
    now,
  });
  files[MANIFEST] = serializeManifest({
    sources: manifestSources,
    operations,
    ...(Object.keys(unmatched).length === 0 ? {} : { unmatched }),
  });

  return {
    changed: await writeArtifacts(directory, files, check),
    problems: [...problems.all],
    problemsByAction: Object.fromEntries(
      [...problems.byAction].map(([action, own]) => [action, [...own]])
    ),
    violatedOperationsByAction,
    otherProblems: [...problems.other.values()],
    specs: raw,
    protocols,
    staleOverlayActions,
    ...(recording.fieldUse ? { fieldUse: recording.fieldUse } : {}),
    ...(recording.untracked ? { untracked: recording.untracked } : {}),
  };
};
