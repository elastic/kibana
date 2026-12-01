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
  downloadName: string;
  title: string;
  typeLabel: string;
  content: string;
  consoleRequest?: ExportJsonConsoleRequest;
}

/** The files built from the prepared state, the document the footer downloads, and an optional banner. */
export interface ExportJsonFileList {
  files: readonly ExportJsonFile[];
  document: Pick<ExportJsonFile, 'downloadName' | 'content'>;
  renderBanner?: (props: { onDismiss: () => void }) => ReactNode;
}
