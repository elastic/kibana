/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import type { OpenApiDocument } from '../../emulator/schema/types';
import type {
  HtmlSourceFormat,
  MarkdownSourceFormat,
  ProtocolFormat,
} from '../../shared/common/manifest';
import type { SpecLoaders } from '../../shared/spec/spec_loaders';
import type { VendorApiLog } from '../../shared/common/vendor_api_files';
import type { DriftProblem } from '../../shared/common/problems';
import type { ProtocolSpec } from '../../shared/spec/protocol_sources';
import type { ActionsRecording } from './record_actions';

export interface UpdateVendorApiOptions {
  readonly connector: ConnectorSpec;
  /** The connector's `vendor_api` folder. */
  readonly directory: string;
  /** Sources to add or point elsewhere, by name; the manifest's are kept otherwise. */
  readonly sources?: Readonly<Record<string, string>>;
  /** Sources that are Markdown or HTML references, GraphQL, MCP or JSON-RPC, by name. */
  readonly formats?: Readonly<
    Record<string, MarkdownSourceFormat | HtmlSourceFormat | ProtocolFormat>
  >;
  /** Per GraphQL, MCP or JSON-RPC source, the URLs the connector calls; see `ManifestSource`. */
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
  /** The GraphQL, MCP and JSON-RPC specs the actions were recorded against, by source. */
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
