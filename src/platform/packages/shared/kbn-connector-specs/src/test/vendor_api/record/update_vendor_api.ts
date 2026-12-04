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
} from '@kbn/connector-emulate';
import type { ConnectorSpec } from '../../../connector_spec';
import { forEachRef } from '../spec/json_pointer';
import { readFixtures } from '../common/fixtures';
import type {
  ManifestCall,
  ManifestOperation,
  ManifestPagination,
  ManifestSource,
  HtmlSourceFormat,
  MarkdownSourceFormat,
  ProtocolFormat,
  UnmatchedRequest,
  VendorApiManifest,
} from '../common/manifest';
import {
  isHtmlFormat,
  isMarkdownFormat,
  isNamedCall,
  preferredOperationsOf,
  isProtocolFormat,
  matchesPathTemplate,
  serializeManifest,
} from '../common/manifest';
import type { VendorApiLog } from '../common/vendor_api_files';
import {
  FIXTURES,
  MANIFEST,
  OVERLAY,
  readManifest,
  readOptional,
  snapshotFile,
} from '../common/vendor_api_files';
import { applyOverlayWithFindings, readOverlay } from '../spec/load_vendor_specs';
import type { ProtocolSpec } from '../spec/protocol_sources';
import { parseProtocolSnapshot, projectProtocolSpec } from '../spec/protocol_sources';
import { projectSpec } from '../spec/project_spec';
import { assessPagination } from './propose_pagination';
import type { DriftProblem } from '../common/drift_problem';
import { otherProblem, problemTextOf } from '../common/drift_problem';
import type { ActionsRecording, RecordingFinding } from './record_actions';
import { recordActions } from './record_actions';
import type { SpecLoaders } from '../spec/spec_loaders';
import { defaultSpecLoaders } from '../spec/spec_loaders';
import { toStableJson } from '../common/stable_json';
import { operationLabel } from '../common/matched_operation';

export interface UpdateVendorApiOptions {
  readonly connector: ConnectorSpec;
  /** The connector's `vendor_api` folder. */
  readonly directory: string;
  /** Sources to add or point elsewhere, by name; the manifest's are kept otherwise. */
  readonly sources?: Readonly<Record<string, string>>;
  /** Sources that are Markdown or HTML references, GraphQL or MCP, by name. */
  readonly formats?: Readonly<
    Record<string, MarkdownSourceFormat | HtmlSourceFormat | ProtocolFormat>
  >;
  /** Per GraphQL or MCP source, the URLs the connector calls; see `ManifestSource`. */
  readonly endpoints?: Readonly<Record<string, readonly string[]>>;
  /** Per Markdown reference, the URL prefixes of the pages to fetch; see `ManifestSource`. */
  readonly pages?: Readonly<Record<string, readonly string[]>>;
  /** Per MCP source, the tool documents to assemble its tools from; see `ManifestSource`. */
  readonly tools?: Readonly<Record<string, readonly string[]>>;
  /**
   * Sources captured now, by name: the document each URL answered with credentials. It replaces
   * the source's snapshot and marks the source captured; see `ManifestSource`.
   */
  readonly captures?: Readonly<Record<string, string>>;
  /** Per source, the `note` to write, replacing the manifest's. */
  readonly notes?: Readonly<Record<string, string>>;
  /**
   * Fetches the full vendor specs. Without it, actions are recorded against the committed
   * snapshots, which only picks up changes on the connector's side.
   */
  readonly refresh?: boolean;
  /** Reports what would change instead of writing it. */
  readonly check?: boolean;
  /** Records which response fields each action reads, copies and returns. */
  readonly trackFields?: boolean;
  readonly fetchText: (url: string) => Promise<string>;
  /** When the document `fetchText` returned for a URL was fetched, if not just now. */
  readonly fetchedAt?: (url: string) => Date | undefined;
  /** How the specs are loaded, such as once for several recordings; see `createSpecLoadersOnce`. */
  readonly loaders?: SpecLoaders;
  readonly now: () => Date;
  readonly log: VendorApiLog;
}

export interface UpdateVendorApiResult {
  /** Files that were written, or with `check`, would be. */
  readonly changed: readonly string[];
  /** What makes the artifacts untrustworthy; the script fails when there are any. */
  readonly problems: readonly string[];
  /** The `problems` of each action, without the action's name in front. */
  readonly problemsByAction: Readonly<Record<string, readonly string[]>>;
  /** Per action, the operations of its requests that break the spec, as `METHOD /path`. */
  readonly violatedOperationsByAction: Readonly<
    Record<string, readonly { readonly source: string; readonly operation: string }[]>
  >;
  /** The `problems` that concern no single action, e.g. a missing pagination declaration. */
  readonly otherProblems: readonly DriftProblem[];
  /** The specs the actions were recorded against, by source, without the overlay. */
  readonly specs: Readonly<Record<string, OpenApiDocument>>;
  /** The GraphQL and MCP specs the actions were recorded against, by source. */
  readonly protocols: Readonly<Record<string, ProtocolSpec>>;
  /**
   * The zero-based indexes of the overlay actions that match nothing in any source; only
   * assessed when every source was fetched, as a snapshot lacks what the connector doesn't call.
   */
  readonly staleOverlayActions: readonly number[];
  /** With `trackFields`, as `recordActions` reports them. */
  readonly fieldUse?: ActionsRecording['fieldUse'];
  readonly untracked?: ActionsRecording['untracked'];
}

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

/** The action a finding is about, when it is about one. */
const actionOf = (finding: RecordingFinding): string | undefined =>
  'action' in finding ? finding.action : undefined;

/**
 * What a finding says, without naming the action it is about: {@link actionOf} has that, and
 * `problemText` puts the two together for the list the script prints.
 */
const describeFinding = (finding: RecordingFinding): string => {
  switch (finding.kind) {
    case 'no-input':
      return `no generated input passes the action's schema; add an input to ${FIXTURES}`;
    case 'handler-error':
      return `the handler threw: ${finding.message}`;
    case 'no-auth-type':
      return `threw before sending a request under every auth type: ${Object.entries(finding.errors)
        .map(([authType, message]) => `${authType}: ${message}`)
        .join('; ')}`;
    case 'auth-type-error':
      return `auth type ${finding.authType} can't be used against the contract mock, so no action was recorded with it: ${finding.message}`;
    case 'request-violation':
      return `${finding.request} breaks the spec: ${finding.violations
        .map(({ message }) => message)
        .join('; ')}`;
    case 'insufficient-scope':
      return `under auth type ${finding.authType}, ${
        finding.operation
      } needs OAuth scopes the auth type doesn't request: ${finding.violations
        .map(({ message }) => message)
        .join(
          '; '
        )}; add one to the auth type's default "scope", or correct the spec's scopes in ${OVERLAY}`;
    case 'read-scope':
      return `has scope 'read' but sent ${finding.request}; if the operation only queries, add it to the action's "queries" in ${FIXTURES}, otherwise correct the scope`;
    case 'unused-query':
      return `lists ${finding.operation} in "queries" in ${FIXTURES}, but no request of a 'read' scoped run needed it; remove it`;
    case 'rejected-response':
      return `the response override for ${finding.operation} breaks the spec: ${finding.violations
        .map(({ message }) => message)
        .join('; ')}`;
    case 'loose-input': {
      const { input, operation, parameter, gap } = finding.loose;
      return `input "${input}" accepts more than ${operation} allows for its ${parameter}, which declares ${gap.keyword} ${gap.vendor} where the input declares ${gap.connector}; tighten the input, or record why it is looser under "looseInputs" in ${FIXTURES}`;
    }
    case 'unused-loose-input':
      return `lists input "${finding.input}" under "looseInputs" in ${FIXTURES}, but it is no looser than the vendor field it feeds; remove it`;
  }
};

/** A finding as the script lists it: the action it is about, then what it says. */
const problemText = (finding: RecordingFinding): string => {
  const action = actionOf(finding);
  const described = describeFinding(finding);
  return action === undefined ? described : `${action}: ${described}`;
};

const PROBLEM_KINDS: Readonly<Record<RecordingFinding['kind'], boolean>> = {
  'no-input': false,
  'handler-error': false,
  'no-auth-type': true,
  'auth-type-error': true,
  'request-violation': true,
  'insufficient-scope': true,
  'read-scope': true,
  'unused-query': true,
  'rejected-response': true,
  'loose-input': true,
  'unused-loose-input': true,
};

const isProblem = ({ kind }: RecordingFinding): boolean => PROBLEM_KINDS[kind];

type SourceFlags = Required<
  Pick<
    UpdateVendorApiOptions,
    'sources' | 'formats' | 'pages' | 'endpoints' | 'tools' | 'captures' | 'notes'
  >
>;

/** Fails on flags that name no source, or ask for a capture the source can't have. */
const validateSourceFlags = (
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
  }
};

/** How each source is read: from the flags, falling back to the manifest. */
const sourceSettingsOf = (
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
  readonly protocols: Record<string, GraphQLSpec | McpSpec>;
  readonly formats: Record<string, ManifestSource['format']>;
  /** The `info.version` of each source loaded in full, rather than read from its snapshot. */
  readonly loaded: Map<string, string | undefined>;
}

/** Each source's spec: from its snapshot, or loaded in full when a refresh or flag asks for it. */
const loadSources = async ({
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
  const protocols: Record<string, GraphQLSpec | McpSpec> = {};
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
        });
        loaded.set(name, undefined);
      } else {
        protocols[name] = parseProtocolSnapshot(declaredFormat, snapshot, endpoints);
      }
      continue;
    }
    if (flags.endpoints[name] !== undefined) {
      throw new Error(`${name}: --endpoint only applies to GraphQL and MCP sources; pass --format`);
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
      if (!isMarkdownFormat(referenceFormat) && pages !== undefined) {
        throw new Error(`${name}: --pages only applies to Markdown references; pass --format`);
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

// Each generated input reports its own findings, which are often the same. The list the script
// prints names the action a problem is about; `byAction` keys by it. A problem about no action
// keeps its parts, so an issue can table it; `addOther` takes the parts, and `add` the text of
// one that has none of its own.
const createProblems = () => {
  const all = new Set<string>();
  const byAction = new Map<string, Set<string>>();
  const other = new Map<string, DriftProblem>();
  const addOther = (problem: DriftProblem, text = problemTextOf(problem)) => {
    all.add(text);
    other.set(text, problem);
  };
  const add = (text: string, action?: string) => {
    if (action === undefined) {
      addOther(otherProblem(text), text);
      return;
    }
    all.add(`${action}: ${text}`);
    const own = byAction.get(action) ?? new Set<string>();
    own.add(text);
    byAction.set(action, own);
  };
  return { all, byAction, other, add, addOther };
};

type Problems = ReturnType<typeof createProblems>;

/**
 * Sorts the recording's findings into problems and warnings, and returns, per action, the
 * operations whose requests break the spec.
 */
const classifyFindings = (
  findings: readonly RecordingFinding[],
  problems: Problems,
  warnings: Set<string>
): UpdateVendorApiResult['violatedOperationsByAction'] => {
  const violated = new Map<string, Map<string, { source: string; operation: string }>>();
  for (const finding of findings) {
    if (finding.kind === 'request-violation' && finding.operation !== undefined) {
      const { source, method, path: operationPath } = finding.operation;
      const operation = operationLabel({ method, path: operationPath });
      const own = violated.get(finding.action) ?? new Map();
      own.set(operationLabel({ source, method, path: operationPath }), { source, operation });
      violated.set(finding.action, own);
    }
    if (isProblem(finding)) {
      problems.add(describeFinding(finding), actionOf(finding));
    } else {
      warnings.add(problemText(finding));
    }
  }
  return Object.fromEntries([...violated].map(([action, own]) => [action, [...own.values()]]));
};

/**
 * The recorded operations as the manifest lists them, with the pagination the manifest declares,
 * or one proposed from the spec for review.
 */
const manifestOperationsOf = ({
  recording,
  previous,
  specs,
  problems,
  warnings,
}: {
  readonly recording: ActionsRecording;
  readonly previous: VendorApiManifest | undefined;
  readonly specs: Readonly<Record<string, OpenApiDocument>>;
  readonly problems: Problems;
  readonly warnings: Set<string>;
}): VendorApiManifest['operations'] => {
  // Assessed operations too, so each is proposed or reported once across actions.
  const declared = new Map<string, ManifestPagination | undefined>(
    Object.values(previous?.operations ?? {})
      .flat()
      .flatMap((call) => {
        if (isNamedCall(call) || !call.pagination) {
          return [];
        }
        const { pagination, ...entry } = call;
        return [[operationLabel(entry), pagination] as const];
      })
  );
  const paginationOf = (operation: ManifestOperation): ManifestPagination | undefined => {
    const key = operationLabel(operation);
    if (declared.has(key)) {
      return declared.get(key);
    }
    const assessment = assessPagination(specs[operation.source], operation);
    const proposed = assessment.listLike ? assessment.proposal : undefined;
    if (assessment.listLike && proposed) {
      warnings.add(
        `${key}: proposed "pagination" from ${proposed.basis} in ${MANIFEST}; review it`
      );
    } else if (assessment.listLike) {
      const { source, method, path: operationPath } = operation;
      problems.addOther({
        kind: 'undeclared-pagination',
        operation: operationLabel({ method, path: operationPath }),
        source,
        reason: assessment.reason,
      });
    }
    declared.set(key, proposed?.pagination);
    return proposed?.pagination;
  };
  return Object.fromEntries(
    Object.entries(recording.operations).map(([action, entries]) => [
      action,
      entries.map((entry): ManifestCall => {
        if (isNamedCall(entry)) {
          return entry;
        }
        const pagination = paginationOf(entry);
        return pagination ? { ...entry, pagination } : entry;
      }),
    ])
  );
};

/**
 * The requests that matched no operation, as the manifest acknowledges them. Any other is a
 * problem: with an operation whose schema is broken, or with the spec.
 */
const reconcileUnmatched = ({
  recording,
  previous,
  problems,
  fetchAll,
}: {
  readonly recording: ActionsRecording;
  readonly previous: VendorApiManifest | undefined;
  readonly problems: Problems;
  readonly fetchAll: boolean;
}): Record<string, UnmatchedRequest[]> => {
  // Operations the mock left out for their broken schemas, which their requests match instead.
  const brokenOperationOf = (method: string, requestPath: string) =>
    recording.invalidOperations.find(({ operation }) => {
      const [brokenMethod, template] = operation.split(' ');
      return (
        brokenMethod.toLowerCase() === method.toLowerCase() &&
        matchesPathTemplate(template, requestPath)
      );
    });
  const unmatched: Record<string, UnmatchedRequest[]> = {};
  for (const [action, requests] of Object.entries(recording.unmatched)) {
    for (const { method, path: requestPath } of requests) {
      const acknowledged = previous?.unmatched?.[action]?.find(
        (entry) => entry.method === method && matchesPathTemplate(entry.path, requestPath)
      );
      if (acknowledged) {
        if (!unmatched[action]?.includes(acknowledged)) {
          unmatched[action] = [...(unmatched[action] ?? []), acknowledged];
        }
        continue;
      }
      const broken = brokenOperationOf(method, requestPath);
      if (broken) {
        problems.add(
          `calls ${broken.operation}, whose schema in the spec is invalid (${broken.location}): ${broken.message}; correct the spec in ${OVERLAY}`,
          action
        );
      } else {
        const refreshHint = fetchAll ? '' : '; if it is new to the connector, rerun with --refresh';
        problems.add(
          `${operationLabel({ method, path: requestPath })} matches no operation of any source; correct the spec in ${OVERLAY}, or add it to "unmatched" in ${MANIFEST} with a reason${refreshHint}`,
          action
        );
      }
    }
  }
  return unmatched;
};

/** Each source's snapshot, projected to what the actions use, and its manifest entry. */
const buildSources = async ({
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
              overlayRefs
            )
          );
    const known = previous?.sources[name];
    const unchanged = (await read(file)) === files[file];
    const apiVersion = loaded.has(name) ? loaded.get(name) : known?.apiVersion;
    const pages = isMarkdownFormat(formats[name]) ? pagesOf(name) : undefined;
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

  // An overlay only applies to the OpenAPI sources, which are the ones in `raw`. A GraphQL or MCP
  // source, captured or not, has nothing for it to match.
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
      `${operation} is left out of the mock, as its schema in the spec is invalid (${location}): ${message}`
    );
  }
  warnings.forEach((warning) => log.warning(warning));
  const unmatched = reconcileUnmatched({ recording, previous, problems, fetchAll });

  const { files, sources: manifestSources } = await buildSources({
    urls,
    previous,
    flags,
    settings,
    sources,
    recording,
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
