/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DependencyList, ReactNode } from 'react';

export type ExportJsonStatus = 'loading' | 'success' | 'error';

export type DownloadExportJson = (filename: string, content: string) => Promise<void> | void;

export type UseConsoleUrl = (
  getLocator: () => { id: string; params: { loadFrom: string } },
  dependencies: DependencyList
) => string | undefined;

export interface ExportJsonOpenInConsoleConfig {
  canShow: boolean;
  getRequest: (jsonValue: string) => string;
  label?: string;
  useUrl?: UseConsoleUrl;
}

export interface ExportJsonSharingData<State extends object> {
  title: string;
  getExportJson: () => State;
}

export interface ExportJsonPreparedState<PreparedState extends object> {
  status: ExportJsonStatus;
  data: PreparedState | undefined;
  warnings: string[];
  error: Error | undefined;
}

export interface ExportJsonPreparationResult<PreparedState extends object> {
  data: PreparedState | undefined;
  warnings: readonly string[];
}

export type PrepareExportJsonFunction<State extends object, PreparedState extends object> = (
  state: State
) => Promise<ExportJsonPreparationResult<PreparedState>>;

/** A request that Open in Console sends for one file. */
export interface ExportJsonConsoleRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  body?: object;
}

/** One file the flyout lists, previews and downloads on its own. */
export interface ExportJsonFile {
  /** Identifies the file in the list; defaults to `downloadName`, so set it when two files can share a download name. */
  id?: string;
  downloadName: string;
  title: string;
  typeLabel: string;
  content: string;
  consoleRequest?: ExportJsonConsoleRequest;
  /** The group the file is listed under; files without one come before the groups. */
  groupId?: string;
  /** Whether the file is included in the export; a file with a value has an include checkbox. */
  isIncluded?: boolean;
  /** Shows a loading state in place of the preview and the download while the caller fetches the content. */
  isLoading?: boolean;
}

/** A labelled group of files, shown under a header with the group's count. */
export interface ExportJsonFileGroup {
  id: string;
  label: string;
}

/** The files built from the prepared state, the document the footer downloads, and an optional banner. */
export interface ExportJsonFileList {
  files: readonly ExportJsonFile[];
  document: Pick<ExportJsonFile, 'downloadName' | 'content' | 'isLoading'>;
  /** The groups, in the order they are listed after the ungrouped files. */
  groups?: readonly ExportJsonFileGroup[];
  /** Called with the files' IDs when the user includes or excludes them; the caller owns `isIncluded`. */
  onIncludedChange?: (fileIds: readonly string[], isIncluded: boolean) => void;
  renderBanner?: (props: { onDismiss: () => void }) => ReactNode;
}
