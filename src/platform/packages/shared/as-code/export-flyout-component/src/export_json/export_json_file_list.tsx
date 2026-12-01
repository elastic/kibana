/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';

import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import { JsonPreview, formatConsoleRequest } from './export_json_panel';
import type { DownloadExportJson, ExportJsonFile, ExportJsonOpenInConsoleConfig } from './types';

const DownloadFileButton = ({
  file: { downloadName, content },
  downloadExportJson,
  dataTestSubjPrefix,
}: {
  file: ExportJsonFile;
  downloadExportJson: DownloadExportJson;
  dataTestSubjPrefix: string;
}) => {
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
        onClick={() => downloadExportJson(downloadName, content)}
        data-test-subj={`${dataTestSubjPrefix}ExportJsonDownloadFile-${downloadName}`}
      />
    </EuiToolTip>
  );
};

/** The file list beside a preview of the selected file. */
export const ExportJsonFileListView = ({
  files,
  selected,
  onSelect,
  previewHeight,
  downloadExportJson,
  openInConsole,
  dataTestSubjPrefix,
}: {
  files: readonly ExportJsonFile[];
  selected: ExportJsonFile;
  onSelect: (downloadName: string) => void;
  previewHeight: number | string;
  downloadExportJson: DownloadExportJson;
  openInConsole?: ExportJsonOpenInConsoleConfig;
  dataTestSubjPrefix: string;
}) => (
  <EuiFlexGroup gutterSize="m" responsive={false} css={{ height: previewHeight }}>
    <EuiFlexItem grow={false} css={{ minWidth: 200, maxWidth: '40%', overflowY: 'auto' }}>
      <ul
        aria-label={i18n.translate('asCodeExport.exportJson.fileListLabel', {
          defaultMessage: 'Files',
        })}
      >
        {files.map((file) => (
          <li key={file.downloadName}>
            <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
              <EuiFlexItem css={{ alignItems: 'flex-start', minWidth: 0 }}>
                <EuiButtonEmpty
                  size="s"
                  flush="left"
                  iconType="document"
                  color={file === selected ? 'primary' : 'text'}
                  aria-current={file === selected}
                  onClick={() => onSelect(file.downloadName)}
                  data-test-subj={`${dataTestSubjPrefix}ExportJsonFile-${file.downloadName}`}
                >
                  {file.title}
                </EuiButtonEmpty>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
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
        ))}
      </ul>
    </EuiFlexItem>
    <EuiFlexItem css={{ minWidth: 0 }}>
      <JsonPreview
        jsonValue={selected.content}
        consoleRequest={
          selected.consoleRequest ? formatConsoleRequest(selected.consoleRequest) : undefined
        }
        openInConsole={openInConsole}
        dataTestSubjPrefix={dataTestSubjPrefix}
        ariaLabel={selected.title}
      />
    </EuiFlexItem>
  </EuiFlexGroup>
);
