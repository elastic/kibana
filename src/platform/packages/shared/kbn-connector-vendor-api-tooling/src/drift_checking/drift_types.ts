/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import type { NewerVersion } from './sources/newer_version';
import type { ProtocolFormat, UnmatchedStatus } from '../shared/common/manifest';
import type { OperationLocation } from './spec_diff/locate_operation';
import type { RecordedFieldUse } from '../record_connectors/record/recorded_field_use';
import type { GraphQLFieldUse } from './graphql/resolve_graphql_field_use';
import type { DriftCoverage } from './drift_coverage';
import type { DriftProblem } from '../shared/common/problems';
import type { VendorApiLog } from '../shared/common/vendor_api_files';
import type { PostForm, PostJson } from '../shared/spec/live_protocol_sources';
import type { SavedSpecs } from '../shared/spec/saved_specs';
import type { DiffSpecs } from './spec_diff/run_oasdiff';

export type ChangeKind = 'breaking' | 'deprecation' | 'non-breaking';

/** A change in the latest vendor spec to an operation the connector calls. */
export interface SpecChange {
  readonly kind: ChangeKind;
  /**
   * The rule: of `oasdiff`, e.g. `response-property-enum-value-added`; of `graphql`, e.g.
   * `FIELD_REMOVED`; for MCP, e.g. `mcp-tool-removed`; or for JSON-RPC, e.g. `jsonrpc-method-
   * removed`.
   */
  readonly id: string;
  readonly text: string;
  /**
   * For changes to an operation: `METHOD /path`, an MCP tool's name, or for GraphQL
   * `QUERY rootField`.
   */
  readonly operation?: string;
  /**
   * The type of the field the change is about, such as `string` or `boolean | string | Slot`, read
   * from the snapshot it is in: the committed one for a field that was removed, else the refreshed
   * one. Missing when the change isn't about a field or its path can't be followed.
   */
  readonly type?: string;
  /** What the type was in the committed snapshot, for a field that was there before. */
  readonly typeBefore?: string;
  /**
   * For keys added to an `allOf` part, such as the base type a chat extends, the path of the field
   * the part is of as the snapshot resolves it, '' for the body itself.
   */
  readonly owner?: string;
  /** GraphQL only: the schema coordinate that changed, e.g. `Item.name`. */
  readonly coordinate?: string;
}

export interface SourceDrift {
  /**
   * - `unchanged` / `changed`: the latest spec loaded and is the same as, or differs from, the
   *   snapshot.
   * - `unreachable`: the latest spec couldn't be fetched or loaded.
   * - `captured`: never fetched; it has no latest until someone captures it again with
   *   credentials.
   * - `not-compared`: it loaded, but another source of the connector didn't, and the actions are
   *   only recorded against all of them at once.
   */
  readonly status: 'unchanged' | 'changed' | 'unreachable' | 'captured' | 'not-compared';
  /**
   * Copied from the manifest: the source's URL names a fixed version or file, so `unchanged`
   * can't show a vendor change.
   */
  readonly pinned?: true;
  readonly error?: string;
  /** For changed sources; undefined when no `oasdiff` was available to classify them. */
  readonly changes?: readonly SpecChange[];
  /** The server URLs of the committed snapshot and of the latest spec, when it loaded. */
  readonly servers?: { readonly snapshot: readonly string[]; readonly latest: readonly string[] };
  /** Where the source is fetched from, as the manifest records it. */
  readonly url?: string;
  /** Set when the vendor names a version above the one the source's URL does; see `latest`. */
  readonly newerVersion?: NewerVersion;
  /**
   * Set when the vendor's release page couldn't be read, so whether a newer version exists is
   * unknown; an open issue stays open until a check can tell.
   */
  readonly newerVersionError?: string;
  /**
   * For GraphQL, MCP and JSON-RPC sources, the manifest's format, which names their snapshot file;
   * other
   * formats all snapshot as OpenAPI.
   */
  readonly format?: ProtocolFormat;
}

/** An operation an action calls, as the committed manifest records it. */
export interface ActionOperation {
  readonly source: string;
  /** `METHOD /path`. */
  readonly operation: string;
  /** Where it is in the latest spec; undefined when the latest specs didn't load. */
  readonly latest?: OperationLocation;
}

/** One of the connector's actions, and what the check found for it. */
export interface ActionDrift {
  readonly action: string;
  readonly operations: readonly ActionOperation[];
  /**
   * Requests the manifest records as matching no operation, with the reason it gives, and
   * `removed` when the vendor removed the endpoint.
   */
  readonly unmatched: readonly {
    readonly operation: string;
    readonly reason: string;
    readonly status?: UnmatchedStatus;
  }[];
  /** Problems recording it, and handling responses, against the committed snapshots. */
  readonly snapshotProblems: readonly string[];
  /**
   * Problems recording it, and handling responses beyond those against the snapshots, against
   * the latest specs; undefined when those didn't load.
   */
  readonly latestProblems?: readonly string[];
  /**
   * The operations whose requests broke the latest specs, as those name them, so `METHOD /path`
   * of a moved operation is its latest path.
   */
  readonly latestViolations?: readonly { readonly source: string; readonly operation: string }[];
  /**
   * What it did with the responses of each operation it calls, by `source METHOD /path`, across
   * the runs against the committed snapshot and the latest spec.
   */
  readonly fieldUse?: Readonly<Record<string, RecordedFieldUse>>;
  /** Whether field use was recorded for every run; false when tracking had to be left off. */
  readonly tracked?: boolean;
  /** Response fields it reads whose schema differs between the snapshot and the latest spec. */
  readonly fieldChanges?: readonly ActionFieldChange[];
  /** For GraphQL root fields, its `fieldUse` by schema coordinate, by `source QUERY field`. */
  readonly graphqlUse?: Readonly<Record<string, GraphQLFieldUse>>;
}

/** A changed response field an action reads. */
export interface ActionFieldChange {
  /** `METHOD /path`, as in the committed manifest. */
  readonly operation: string;
  readonly field: string;
  readonly changes: readonly string[];
  /** The values an enum gained, until running the action against them verifies them. */
  readonly newValues?: readonly string[];
  /** The JSON type of `newValues` when it isn't a string. */
  readonly newValueType?: 'number' | 'boolean';
}

/** An overlay action that matches nothing in the latest specs. */
export interface StaleCorrection {
  /** Zero-based, as in the overlay's `actions`. */
  readonly index: number;
  readonly target: string;
  /** For a target under `$.paths`, where its path is in the latest specs. */
  readonly latest?: OperationLocation;
}

/**
 * - `healthy`: the actions pass against the committed snapshots and the latest specs.
 * - `vendor-drift`: they pass against the snapshots but not against the latest specs.
 * - `kibana-regression`: they fail against the snapshots already.
 * - `unknown`: a latest spec couldn't be loaded.
 *
 * Passing means recording the actions finds no problem, and neither do the response handling
 * checks: how the handlers handle boundary, paginated and error responses.
 */
export type DriftVerdict = 'healthy' | 'vendor-drift' | 'kibana-regression' | 'unknown';

/** What to do about it: nothing, a PR refreshing the artifacts, or an issue. */
export type DriftOutcome = 'none' | 'refresh' | 'issue';

/** A source the vendor has a newer version of, and where that version is. */
export interface NewerSource extends NewerVersion {
  /** The newer version's URL; see `latest.next` in the manifest. */
  readonly url: string;
  /** Set when the connector sends the version itself; see `latest.sentByConnector`. */
  readonly sentByConnector?: true;
}

/**
 * The check of the connector against the newer versions its vendors name, as if its sources had
 * moved to them: the same comparison as against the latest specs, by the same rules.
 */
export interface NewerVersionCheck {
  readonly sources: Readonly<Record<string, NewerSource>>;
  /** Whether the connector passes against them by the rules of a refresh; see `refreshOutcomeOf`. */
  readonly validates: boolean;
  /**
   * Whether the connector sends one of the versions itself, so moving to them changes what it
   * calls: the check never moves such a connector, and a newer version it passes against gets an
   * issue instead of going in the refresh PR.
   */
  readonly sentByConnector: boolean;
  /** Why the newer versions couldn't be checked, such as one that didn't load. */
  readonly error?: string;
  /** The drift against the newer versions; undefined when they couldn't be checked. */
  readonly drift?: ConnectorDrift;
}

export interface ConnectorDrift {
  readonly connector: string;
  readonly sources: Readonly<Record<string, SourceDrift>>;
  /** Whether the actions call other operations against the latest specs. */
  readonly operationsChanged: boolean;
  /** Problems recording the actions, and handling responses, against the committed snapshots. */
  readonly snapshotProblems: readonly string[];
  /**
   * Problems recording them, and handling responses beyond those against the snapshots, against
   * the latest specs; undefined when those didn't load.
   */
  readonly latestProblems?: readonly string[];
  readonly verdict: DriftVerdict;
  readonly outcome: DriftOutcome;
  // The fields below describe the findings for the drift issue. Reports written before they
  // existed lack them, which is why they are optional; `actions` tells the two apart. Only
  // `conclusionsOf` in `drift_issue` reads them, so that is the one place that has to
  // know a report may be of either kind.
  readonly displayName?: string;
  /** The connector's folder, relative to the repository root. */
  readonly folder?: string;
  /** When the check ran, as an ISO timestamp. */
  readonly checkedAt?: string;
  /** Every action of the connector. */
  readonly actions?: readonly ActionDrift[];
  /** How many of its actions and sources the check covers. */
  readonly coverage?: DriftCoverage;
  /** Problems that concern no single action, e.g. a missing pagination declaration. */
  readonly otherProblems?: {
    readonly snapshot: readonly DriftProblem[];
    readonly latest?: readonly DriftProblem[];
  };
  readonly staleCorrections?: readonly StaleCorrection[];
  /** The zero-based index of the overlay action that targets the servers, if any. */
  readonly serversCorrection?: number;
  /**
   * When a source's vendor names a newer version and the latest specs were compared: the check
   * against the newer versions. It doesn't change the outcome, which is about the latest specs.
   */
  readonly newer?: NewerVersionCheck;
}

/** A connector the check couldn't run on at all. */
export interface FailedDrift {
  readonly connector: string;
  readonly error: string;
}

/** An entry of the `--drift` report. */
export type DriftReportEntry = ConnectorDrift | FailedDrift;

export interface DetectDriftOptions {
  readonly connector: ConnectorSpec;
  /** The connector's `vendor_api` folder, which is only read. */
  readonly directory: string;
  readonly fetchText: (url: string) => Promise<string>;
  /**
   * Fetches with the headers given. It is what sends an `authenticated` source's credential, to the
   * origin of that source only, so a connector that has one needs it.
   */
  readonly fetchWithHeaders?: (url: string, headers: Record<string, string>) => Promise<string>;
  /** Sends the requests of an authenticated GraphQL or MCP source that asks its server. */
  readonly postJson?: PostJson;
  /** Sends the token requests of an authenticated source whose credential is an OAuth client. */
  readonly postForm?: PostForm;
  /** Saves what the authenticated sources answer, or reads it instead of using credentials. */
  readonly savedSpecs?: SavedSpecs;
  /**
   * Reads the pages sources name in `latest`; defaults to `fetchText`. Specs choose the URLs
   * `fetchText` reads, through their `$ref`s, so only this one may send credentials.
   */
  readonly fetchLatestPage?: (url: string) => Promise<string>;
  readonly now: () => Date;
  readonly log: VendorApiLog;
  /** Classifies spec changes; defaults to `oasdiff changelog`. */
  readonly diff?: DiffSpecs;
  /** The connector's folder relative to the repository root, recorded for links. */
  readonly folder?: string;
}
