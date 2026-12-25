/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import type { ReactNode } from 'react';

import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiCheckbox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';

import { JsonPreview, LoadingState, formatConsoleRequest } from './export_json_panel';
import type {
  DownloadExportJson,
  ExportJsonFile,
  ExportJsonFileGroup,
  ExportJsonFileList,
  ExportJsonOpenInConsoleConfig,
} from './types';

/** The ID that tells a file apart from the others in the list. */
export const getFileId = ({ id, downloadName }: ExportJsonFile): string => id ?? downloadName;

const DownloadFileButton = ({
  file,
  downloadExportJson,
  dataTestSubjPrefix,
}: {
  file: ExportJsonFile;
  downloadExportJson: DownloadExportJson;
  dataTestSubjPrefix: string;
}) => {
  const { downloadName, content, isLoading } = file;
  const label = i18n.translate('asCodeExport.exportJson.downloadFileLabel', {
    defaultMessage: 'Download {downloadName}',
    values: { downloadName },
  });
  return (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <EuiButtonIcon
        iconType="download"
        size="xs"
        aria-label={label}
        isDisabled={isLoading}
        onClick={() => downloadExportJson(downloadName, content)}
        data-test-subj={`${dataTestSubjPrefix}ExportJsonDownloadFile-${getFileId(file)}`}
      />
    </EuiToolTip>
  );
};

interface FileSection {
  group?: ExportJsonFileGroup;
  files: readonly ExportJsonFile[];
}

/** Orders the files as listed: the ungrouped files, then each non-empty group in the order given. */
export const toFileSections = ({ files, groups = [] }: ExportJsonFileList): FileSection[] => {
  const groupIds = new Set(groups.map(({ id }) => id));
  const ungrouped = files.filter(({ groupId }) => groupId === undefined || !groupIds.has(groupId));
  return [
    { files: ungrouped },
    ...groups.map((group) => ({
      group,
      files: files.filter(({ groupId }) => groupId === group.id),
    })),
  ].filter(({ files: sectionFiles }) => sectionFiles.length > 0);
};

/** Dims an excluded file's title and type, leaving its checkbox and badge at full strength. */
const excludedCss = css({ opacity: 0.6 });

const IncludeCheckbox = ({
  file,
  onIncludedChange,
  dataTestSubjPrefix,
}: {
  file: ExportJsonFile;
  onIncludedChange: ExportJsonFileList['onIncludedChange'];
  dataTestSubjPrefix: string;
}) => {
  const checkboxId = useGeneratedHtmlId({ prefix: 'exportJsonInclude' });
  const { title, isIncluded } = file;
  const fileId = getFileId(file);
  return (
    <EuiCheckbox
      id={checkboxId}
      checked={isIncluded}
      onChange={({ target: { checked } }) => onIncludedChange?.([fileId], checked)}
      aria-label={i18n.translate('asCodeExport.exportJson.includeFileLabel', {
        defaultMessage: 'Include {title} in export',
        values: { title },
      })}
      data-test-subj={`${dataTestSubjPrefix}ExportJsonInclude-${fileId}`}
    />
  );
};

const FileRow = ({
  file,
  isSelected,
  onSelect,
  hasSelection,
  onIncludedChange,
  downloadExportJson,
  dataTestSubjPrefix,
}: {
  file: ExportJsonFile;
  isSelected: boolean;
  onSelect: (fileId: string) => void;
  hasSelection: boolean;
  onIncludedChange: ExportJsonFileList['onIncludedChange'];
  downloadExportJson: DownloadExportJson;
  dataTestSubjPrefix: string;
}) => {
  const isExcluded = file.isIncluded === false;
  return (
    <li>
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
        {file.isIncluded !== undefined && (
          <EuiFlexItem grow={false}>
            <IncludeCheckbox
              file={file}
              onIncludedChange={onIncludedChange}
              dataTestSubjPrefix={dataTestSubjPrefix}
            />
          </EuiFlexItem>
        )}
        <EuiFlexItem
          css={[{ alignItems: 'flex-start', minWidth: 0 }, isExcluded ? excludedCss : undefined]}
        >
          <EuiButtonEmpty
            aria-label={
              hasSelection
                ? i18n.translate('asCodeExport.exportJson.previewFileLabel', {
                    defaultMessage: 'Preview {title}',
                    values: { title: file.title },
                  })
                : undefined
            }
            size="s"
            flush="left"
            iconType="document"
            color={isSelected ? 'primary' : 'text'}
            aria-current={isSelected}
            onClick={() => onSelect(getFileId(file))}
            data-test-subj={`${dataTestSubjPrefix}ExportJsonFile-${getFileId(file)}`}
          >
            {file.title}
          </EuiButtonEmpty>
        </EuiFlexItem>
        {isExcluded && (
          <EuiFlexItem grow={false}>
            <EuiBadge color="default">
              {i18n.translate('asCodeExport.exportJson.excludedBadge', {
                defaultMessage: 'Excluded',
              })}
            </EuiBadge>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false} css={isExcluded ? excludedCss : undefined}>
          <EuiBadge color="hollow">{file.typeLabel}</EuiBadge>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <DownloadFileButton
            file={file}
            downloadExportJson={downloadExportJson}
            dataTestSubjPrefix={dataTestSubjPrefix}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
    </li>
  );
};

const GroupSection = ({
  group: { id, label },
  files,
  onIncludedChange,
  dataTestSubjPrefix,
  children,
}: {
  group: ExportJsonFileGroup;
  files: readonly ExportJsonFile[];
  onIncludedChange: ExportJsonFileList['onIncludedChange'];
  dataTestSubjPrefix: string;
  children: ReactNode;
}) => {
  const selectAllId = useGeneratedHtmlId({ prefix: 'exportJsonSelectAll', suffix: id });
  const header = i18n.translate('asCodeExport.exportJson.fileGroupHeader', {
    defaultMessage: '{label} ({count})',
    values: { label, count: files.length },
  });
  const selectable = files.filter(({ isIncluded }) => isIncluded !== undefined);
  const includedCount = selectable.filter(({ isIncluded }) => isIncluded).length;
  const isAllIncluded = includedCount === selectable.length;

  return (
    <li>
      <EuiTitle size="xxxs">
        <h3>
          {selectable.length > 0 ? (
            <EuiCheckbox
              id={selectAllId}
              label={header}
              checked={isAllIncluded}
              indeterminate={includedCount > 0 && !isAllIncluded}
              onChange={() => onIncludedChange?.(selectable.map(getFileId), !isAllIncluded)}
              data-test-subj={`${dataTestSubjPrefix}ExportJsonSelectAll-${id}`}
            />
          ) : (
            header
          )}
        </h3>
      </EuiTitle>
      <ul aria-label={header}>{children}</ul>
    </li>
  );
};

/** The file list beside a preview of the selected file. */
export const ExportJsonFileListView = ({
  sections,
  onIncludedChange,
  selected,
  onSelect,
  previewHeight,
  downloadExportJson,
  openInConsole,
  dataTestSubjPrefix,
}: {
  sections: readonly FileSection[];
  onIncludedChange: ExportJsonFileList['onIncludedChange'];
  selected: ExportJsonFile;
  onSelect: (fileId: string) => void;
  previewHeight: number | string;
  downloadExportJson: DownloadExportJson;
  openInConsole?: ExportJsonOpenInConsoleConfig;
  dataTestSubjPrefix: string;
}) => {
  const hasSelection = sections.some(({ files }) =>
    files.some(({ isIncluded }) => isIncluded !== undefined)
  );
  const renderRows = (files: readonly ExportJsonFile[]) =>
    files.map((file) => (
      <FileRow
        key={getFileId(file)}
        file={file}
        isSelected={file === selected}
        onSelect={onSelect}
        hasSelection={hasSelection}
        onIncludedChange={onIncludedChange}
        downloadExportJson={downloadExportJson}
        dataTestSubjPrefix={dataTestSubjPrefix}
      />
    ));

  return (
    <EuiFlexGroup gutterSize="m" responsive={false} css={{ height: previewHeight }}>
      <EuiFlexItem grow={false} css={{ minWidth: 200, maxWidth: '40%', overflowY: 'auto' }}>
        <ul
          aria-label={i18n.translate('asCodeExport.exportJson.fileListLabel', {
            defaultMessage: 'Files',
          })}
        >
          {sections.map(({ group, files }) =>
            group ? (
              <GroupSection
                key={group.id}
                group={group}
                files={files}
                onIncludedChange={onIncludedChange}
                dataTestSubjPrefix={dataTestSubjPrefix}
              >
                {renderRows(files)}
              </GroupSection>
            ) : (
              <React.Fragment key="ungrouped">{renderRows(files)}</React.Fragment>
            )
          )}
        </ul>
      </EuiFlexItem>
      <EuiFlexItem css={{ minWidth: 0 }}>
        {selected.isLoading ? (
          <LoadingState dataTestSubjPrefix={dataTestSubjPrefix} />
        ) : (
          <JsonPreview
            jsonValue={selected.content}
            consoleRequest={
              selected.consoleRequest ? formatConsoleRequest(selected.consoleRequest) : undefined
            }
            openInConsole={openInConsole}
            dataTestSubjPrefix={dataTestSubjPrefix}
            ariaLabel={selected.title}
          />
        )}
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
