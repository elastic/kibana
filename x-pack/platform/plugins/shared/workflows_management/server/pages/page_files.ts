/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Observable } from 'rxjs';
import type { Readable } from 'stream';
import type { FileServiceStart, FilesSetup } from '@kbn/files-plugin/server';
import { i18n } from '@kbn/i18n';
import { WorkflowsManagementApiActions } from '@kbn/workflows';
import type { PageInputIssue } from '@kbn/workflows/spec/lib/page_inputs';
import type { PageInputs } from '@kbn/workflows/spec/schema/triggers/page_trigger_schema';
import {
  WORKFLOW_PAGE_FILE_FORMAT,
  WORKFLOW_PAGE_FILE_MAX_BYTES,
} from '@kbn/workflows-pages-plugin/common';
import type { WorkflowPageRef } from './page_secret';

/** The file kind of the files a page visitor uploads. */
export const WORKFLOW_PAGE_FILE_KIND = 'workflowsPageFile';

/** The page a file was uploaded to. A submit takes only the files of its own page. */
interface PageFileMeta {
  spaceId: string;
  workflowId: string;
  pageId: string;
}

/** What a step reads for a file field: `page.inputs.<field>`. */
export interface PageFileValue {
  id: string;
  name: string;
  mime_type: string;
  size: number;
  sha256?: string;
  /** The Kibana path that downloads the file. It needs a session with workflow execution read. */
  download_path: string;
}

const FILE_NOT_FOUND_MESSAGE = i18n.translate('workflows.pages.fileNotFoundMessage', {
  defaultMessage: 'Upload the file again.',
});

/**
 * Registers the file kind. It has no create or upload route: a visitor uploads only through the
 * page route, which checks the page secret. A Kibana user with execution read can download.
 */
export const registerPageFileKind = (files: FilesSetup): void => {
  files.registerFileKind({
    id: WORKFLOW_PAGE_FILE_KIND,
    maxSizeBytes: WORKFLOW_PAGE_FILE_MAX_BYTES,
    hashes: ['sha256'],
    http: {
      download: { requiredPrivileges: [WorkflowsManagementApiActions.readExecution] },
      getById: { requiredPrivileges: [WorkflowsManagementApiActions.readExecution] },
    },
  });
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The names of the top-level fields with `format: file`. */
export const getPageFileFields = (inputs: PageInputs | undefined): string[] =>
  Object.entries(inputs?.properties ?? {})
    .filter(
      ([, field]) =>
        isRecord(field) && field.type === 'string' && field.format === WORKFLOW_PAGE_FILE_FORMAT
    )
    .map(([name]) => name);

export const getPageFileDownloadPath = (id: string): string =>
  `/api/files/files/${WORKFLOW_PAGE_FILE_KIND}/${id}/blob`;

/** Stores one upload, bound to the page. Returns the file JSON. */
export const storePageFile = async ({
  fileService,
  ref,
  name,
  mimeType,
  content,
  abort$,
}: {
  fileService: FileServiceStart;
  ref: WorkflowPageRef;
  name: string;
  mimeType: string;
  content: Readable;
  abort$?: Observable<unknown>;
}) => {
  const meta: PageFileMeta = {
    spaceId: ref.spaceId,
    workflowId: ref.workflowId,
    pageId: ref.pageId,
  };
  const file = await fileService.create<PageFileMeta>({
    name,
    mime: mimeType,
    fileKind: WORKFLOW_PAGE_FILE_KIND,
    meta,
  });
  try {
    const uploaded = await file.uploadContent(content, abort$);
    return uploaded.toJSON();
  } catch (error) {
    await file.delete().catch(() => {});
    throw error;
  }
};

const belongsTo = (meta: unknown, ref: WorkflowPageRef): boolean =>
  isRecord(meta) &&
  meta.spaceId === ref.spaceId &&
  meta.workflowId === ref.workflowId &&
  meta.pageId === ref.pageId;

/**
 * Replaces the file token of each file field with the file details a step reads. A token of
 * another page, of a missing file, or of an upload that did not finish is an invalid field.
 */
export const resolvePageFiles = async ({
  fileService,
  ref,
  inputs,
  values,
}: {
  fileService: FileServiceStart;
  ref: WorkflowPageRef;
  inputs: PageInputs | undefined;
  values: Record<string, unknown>;
}): Promise<
  { success: true; data: Record<string, unknown> } | { success: false; issues: PageInputIssue[] }
> => {
  const data = { ...values };
  const issues: PageInputIssue[] = [];
  const fields = getPageFileFields(inputs).filter((name) => typeof values[name] === 'string');
  for (const name of fields) {
    const file = await fileService
      .getById<PageFileMeta>({ id: values[name] as string })
      .catch(() => undefined);
    const json = file?.toJSON();
    const isValid =
      json !== undefined &&
      json.fileKind === WORKFLOW_PAGE_FILE_KIND &&
      json.status === 'READY' &&
      belongsTo(json.meta, ref);
    if (json && isValid) {
      const value: PageFileValue = {
        id: json.id,
        name: json.name,
        mime_type: json.mimeType ?? 'application/octet-stream',
        size: json.size ?? 0,
        ...(json.hash?.sha256 ? { sha256: json.hash.sha256 } : {}),
        download_path: getPageFileDownloadPath(json.id),
      };
      data[name] = value;
    } else {
      issues.push({ path: [name], message: FILE_NOT_FOUND_MESSAGE });
    }
  }
  return issues.length ? { success: false, issues } : { success: true, data };
};
