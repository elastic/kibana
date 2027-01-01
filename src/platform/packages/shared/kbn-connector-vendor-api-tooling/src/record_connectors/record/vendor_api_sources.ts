/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ProtocolSpec } from '../../emulator/fetch/protocol_spec';
import type { OpenApiDocument } from '../../emulator/schema/types';
import type { OverlayDocument } from '../../emulator/protocols/openapi/overlay/apply_overlay';
import type { UpdateVendorApiOptions } from './update_vendor_api_types';
import type {
  HtmlSourceFormat,
  ManifestSource,
  MarkdownSourceFormat,
  VendorApiManifest,
} from '../../shared/common/manifest';
import {
  isHtmlFormat,
  isJsonRpcReferenceFormat,
  isMarkdownFormat,
  isMultiPageHtmlFormat,
  isPagedReferenceFormat,
  takesPages,
  isNamedCall,
  isProtocolFormat,
} from '../../shared/common/manifest';
import type { SpecLoaders } from '../../shared/spec/spec_loaders';
import type { VendorApiLog } from '../../shared/common/vendor_api_files';
import { snapshotFile } from '../../shared/common/vendor_api_files';
import { parseProtocolSnapshot, projectProtocolSpec } from '../../shared/spec/protocol_sources';
import type { ActionsRecording } from './record_actions';
import { forEachRef } from '../../emulator/schema/json_tree';
import { toStableJson } from '../../shared/common/stable_json';
import { projectSpec } from '../../shared/spec/project_spec';

export type SourceFlags = Required<
  Pick<
    UpdateVendorApiOptions,
    'sources' | 'formats' | 'pages' | 'endpoints' | 'tools' | 'captures' | 'notes'
  >
>;

/** Fails on flags that name no source, or ask for a capture the source can't have. */
export const validateSourceFlags = (
  flags: SourceFlags,
  urls: Readonly<Record<string, string>>,
  previous: VendorApiManifest | undefined
): void => {
  for (const name of [
    ...Object.keys(flags.formats),
    ...Object.keys(flags.pages),
    ...Object.keys(flags.endpoints),
    ...Object.keys(flags.tools),
    ...Object.keys(flags.captures),
    ...Object.keys(flags.notes),
  ]) {
    if (!(name in urls)) {
      throw new Error(
        `--format, --pages, --endpoint, --tool, --capture and --note name a source, but there is no source "${name}"`
      );
    }
  }
  for (const name of Object.keys(flags.captures)) {
    const known = previous?.sources[name];
    // The note of a source captured before says what capturing it took; any other note doesn't.
    if (flags.notes[name] === undefined && !known?.captured) {
      throw new Error(
        `--capture marks ${name} captured, which needs a note saying what capturing it took; pass --note ${name}="..."`
      );
    }
    if ((flags.tools[name] ?? known?.tools) !== undefined) {
      throw new Error(
        `${name} is assembled from --tool documents, which are fetched without credentials; --capture takes a single document`
      );
    }
    if (isMarkdownFormat(flags.formats[name] ?? known?.format)) {
      throw new Error(
        `${name} is a Markdown reference, read from an index and the pages it links to; --capture takes a single document`
      );
    }
    if (isMultiPageHtmlFormat(flags.formats[name] ?? known?.format)) {
      throw new Error(
        `${name} is a Tenable.sc or Qualys reference, read from a page per operation; --capture takes a single document`
      );
    }
    if ((flags.formats[name] ?? known?.format) === 'checkpoint-docgen') {
      throw new Error(
        `${name} is a Check Point reference, read from apis.json and the examples.json next to it; --capture takes a single document`
      );
    }
    if (isJsonRpcReferenceFormat(flags.formats[name] ?? known?.format)) {
      throw new Error(
        `${name} is a JSON-RPC reference, read from a page per method; --capture takes a single document`
      );
    }
  }
};

/** How each source is read: from the flags, falling back to the manifest. */
export const sourceSettingsOf = (
  flags: SourceFlags,
  urls: Readonly<Record<string, string>>,
  previous: VendorApiManifest | undefined,
  fetchText: (url: string) => Promise<string>
) => ({
  isCaptured: (name: string): boolean =>
    name in flags.captures || previous?.sources[name]?.captured === true,
  // A captured source is loaded from the document captured for it and nothing else: any other
  // URL it needs, such as an external `$ref`, would only answer to credentials too.
  fetchTextOf:
    (name: string) =>
    async (url: string): Promise<string> => {
      if (!(name in flags.captures)) {
        return fetchText(url);
      }
      if (url !== urls[name]) {
        throw new Error(
          `${name} is captured from one document, but loading it also needs ${url}; capture a self-contained document`
        );
      }
      return flags.captures[name];
    },
  // The formats whose source can't be told from its document, so the loader has to be told.
  referenceFormatOf: (name: string): MarkdownSourceFormat | HtmlSourceFormat | undefined => {
    const format = flags.formats[name] ?? previous?.sources[name]?.format;
    return isMarkdownFormat(format) || isHtmlFormat(format) ? format : undefined;
  },
  pagesOf: (name: string): readonly string[] | undefined =>
    flags.pages[name] ?? previous?.sources[name]?.pages,
  toolsOf: (name: string): readonly string[] | undefined =>
    flags.tools[name] ?? previous?.sources[name]?.tools,
});

type SourceSettings = ReturnType<typeof sourceSettingsOf>;

// A captured source's snapshot is the only copy of it, taken from the URL it names, so neither
// can change without capturing it again.
const rejectChangesToCapture = (flags: SourceFlags, name: string, known: ManifestSource) => {
  const differs = (flag: unknown, current: unknown) =>
    flag !== undefined && JSON.stringify(flag) !== JSON.stringify(current);
  const changes = [
    differs(flags.sources[name], known.url),
    differs(flags.formats[name], known.format),
    differs(flags.pages[name], known.pages),
    differs(flags.endpoints[name], known.endpoints),
    differs(flags.tools[name], known.tools),
  ];
  if (changes.some(Boolean)) {
    throw new Error(
      `${name} is captured from ${known.url}, so --source, --format, --pages, --endpoint and ` +
        `--tool can't change it without capturing it again: pass --capture ${name}=<file> too.`
    );
  }
};

// Nothing takes the network to a captured source, which only answers to credentials: it is only
// ever read from its snapshot, or from the document passed with --capture.
const requireCapture = (name: string): never => {
  throw new Error(
    `${name} is captured but has no snapshot; capture it again with --capture ${name}=<file>`
  );
};

interface LoadedSources {
  readonly raw: Record<string, OpenApiDocument>;
  readonly protocols: Record<string, ProtocolSpec>;
  readonly formats: Record<string, ManifestSource['format']>;
  /** The `info.version` of each source loaded in full, rather than read from its snapshot. */
  readonly loaded: Map<string, string | undefined>;
}

/** Each source's spec: from its snapshot, or loaded in full when a refresh or flag asks for it. */
export const loadSources = async ({
  urls,
  previous,
  flags,
  settings,
  fetchAll,
  read,
  loaders,
  log,
}: {
  readonly urls: Readonly<Record<string, string>>;
  readonly previous: VendorApiManifest | undefined;
  readonly flags: SourceFlags;
  readonly settings: SourceSettings;
  readonly fetchAll: boolean;
  readonly read: (file: string) => Promise<string | undefined>;
  readonly loaders: SpecLoaders;
  readonly log: VendorApiLog;
}): Promise<LoadedSources> => {
  const { isCaptured, fetchTextOf, referenceFormatOf, pagesOf, toolsOf } = settings;
  const raw: Record<string, OpenApiDocument> = {};
  const protocols: Record<string, ProtocolSpec> = {};
  const formats: Record<string, ManifestSource['format']> = {};
  const loaded = new Map<string, string | undefined>();
  for (const [name, url] of Object.entries(urls)) {
    const known = previous?.sources[name];
    const declaredFormat = flags.formats[name] ?? known?.format;
    const captured = isCaptured(name);
    const capturing = name in flags.captures;
    if (known?.captured && !capturing) {
      rejectChangesToCapture(flags, name, known);
    }
    // A capture replaces the snapshot. A captured source is never fetched again, so a refresh
    // keeps its snapshot; any other source is fetched in full when a refresh or flag asks for it.
    const readSnapshot = (format: ManifestSource['format'] | undefined) =>
      capturing || (fetchAll && !captured) ? undefined : read(snapshotFile(name, format));
    const endpoints = flags.endpoints[name] ?? known?.endpoints;
    if (isProtocolFormat(declaredFormat)) {
      if (endpoints === undefined) {
        throw new Error(`${name}: a ${declaredFormat} source needs --endpoint`);
      }
      formats[name] = declaredFormat;
      const tools = toolsOf(name);
      if (tools !== undefined && declaredFormat !== 'mcp') {
        throw new Error(`${name}: --tool only applies to MCP sources`);
      }
      const pages = takesPages(declaredFormat) ? pagesOf(name) : undefined;
      if (isJsonRpcReferenceFormat(declaredFormat) && pages === undefined) {
        throw new Error(`${name}: a ${declaredFormat} source needs --pages, its method pages`);
      }
      const snapshot = await readSnapshot(declaredFormat);
      if (snapshot === undefined) {
        if (captured && !capturing) {
          requireCapture(name);
        }
        log.info(capturing ? `Loading ${name} from its capture` : `Loading ${name} from ${url}`);
        protocols[name] = await loaders.protocol({
          url,
          fetchText: fetchTextOf(name),
          format: declaredFormat,
          endpoints,
          tools,
          pages,
        });
        const spec = protocols[name];
        // OpenRPC documents name their API's version; GraphQL schemas and MCP tool lists don't.
        loaded.set(name, spec.format === 'openrpc' ? spec.document.info.version : undefined);
      } else {
        protocols[name] = parseProtocolSnapshot(declaredFormat, snapshot, endpoints);
      }
      continue;
    }
    if (flags.endpoints[name] !== undefined) {
      throw new Error(
        `${name}: --endpoint only applies to GraphQL, MCP and JSON-RPC sources; pass --format`
      );
    }
    if (flags.tools[name] !== undefined) {
      throw new Error(`${name}: --tool only applies to MCP sources; pass --format`);
    }
    const snapshot = await readSnapshot(declaredFormat);
    if (snapshot === undefined) {
      if (captured && !capturing) {
        requireCapture(name);
      }
      const referenceFormat = referenceFormatOf(name);
      const pages = pagesOf(name);
      if (!isPagedReferenceFormat(referenceFormat) && pages !== undefined) {
        throw new Error(
          `${name}: --pages only applies to Markdown, Tenable.sc and Qualys references; pass --format`
        );
      }
      log.info(capturing ? `Loading ${name} from its capture` : `Loading ${name} from ${url}`);
      const { format, apiVersion, document } = await loaders.vendor(url, fetchTextOf(name), {
        format: referenceFormat,
        pages,
      });
      formats[name] = format;
      raw[name] = document;
      loaded.set(name, apiVersion);
    } else {
      raw[name] = JSON.parse(snapshot);
      formats[name] = previous?.sources[name]?.format ?? 'openapi';
    }
  }
  return { raw, protocols, formats, loaded };
};

/** Each source's snapshot, projected to what the actions use, and its manifest entry. */
export const buildSources = async ({
  urls,
  previous,
  flags,
  settings,
  sources: { raw, protocols, formats, loaded },
  recording,
  overlay,
  read,
  fetchedAtOf,
  now,
}: {
  readonly urls: Readonly<Record<string, string>>;
  readonly previous: VendorApiManifest | undefined;
  readonly flags: SourceFlags;
  readonly settings: SourceSettings;
  readonly sources: LoadedSources;
  readonly recording: ActionsRecording;
  readonly overlay: OverlayDocument | undefined;
  readonly read: (file: string) => Promise<string | undefined>;
  readonly fetchedAtOf: UpdateVendorApiOptions['fetchedAt'];
  readonly now: () => Date;
}): Promise<{ files: Record<string, string>; sources: Record<string, ManifestSource> }> => {
  const { isCaptured, pagesOf, toolsOf } = settings;
  // Offline runs apply the overlay to the snapshots, so they keep what its updates reference.
  const overlayRefs: string[] = [];
  overlay?.actions.forEach(({ update }) => forEachRef(update, (ref) => overlayRefs.push(ref)));
  const files: Record<string, string> = {};
  const sources: Record<string, ManifestSource> = {};
  for (const name of Object.keys(urls)) {
    const used = Object.values(recording.operations)
      .flat()
      .filter(({ source }) => source === name);
    const file = snapshotFile(name, formats[name]);
    files[file] =
      name in protocols
        ? projectProtocolSpec(
            protocols[name],
            [
              ...used.filter(isNamedCall).map((call) => call.name),
              ...(recording.namedRootFields[name] ?? []),
            ],
            recording.namedTypes[name]
          )
        : toStableJson(
            projectSpec(
              raw[name],
              used.flatMap((call) => (isNamedCall(call) ? [] : [call])),
              overlayRefs,
              recording.expanded[name]
            )
          );
    const known = previous?.sources[name];
    const unchanged = (await read(file)) === files[file];
    const apiVersion = loaded.has(name) ? loaded.get(name) : known?.apiVersion;
    const pages = takesPages(formats[name]) ? pagesOf(name) : undefined;
    // A capture is never read through the spec cache, which may hold an older copy of its URL.
    const fetchedAt = unchanged
      ? known?.fetchedAt
      : ((name in flags.captures ? undefined : fetchedAtOf?.(urls[name])) ?? now()).toISOString();
    const note = flags.notes[name] ?? known?.note;
    const endpoints = flags.endpoints[name] ?? known?.endpoints;
    const tools = formats[name] === 'mcp' ? toolsOf(name) : undefined;
    sources[name] = {
      format: formats[name],
      url: urls[name],
      ...(name in protocols && endpoints ? { endpoints: [...endpoints] } : {}),
      ...(tools === undefined ? {} : { tools: [...tools] }),
      ...(isCaptured(name) ? { captured: true as const } : {}),
      // Moving a pinned source to the vendor's next version is how it is refreshed, so both marks
      // stay; remove them by hand once a source follows the vendor. A capture replaces the source
      // with one that is never fetched, which can't also be pinned or follow a release page.
      ...(!isCaptured(name) && known?.pinned ? { pinned: true as const } : {}),
      ...(!isCaptured(name) && known?.latest ? { latest: known.latest } : {}),
      ...(pages === undefined ? {} : { pages: [...pages] }),
      ...(apiVersion === undefined ? {} : { apiVersion }),
      fetchedAt: fetchedAt ?? now().toISOString(),
      ...(note === undefined ? {} : { note }),
    };
  }
  return { files, sources };
};
