/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useMemo, useState } from 'react';

import {
  EuiBetaBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiSpacer,
  EuiTitle,
  euiFullHeight,
  useEuiPaddingSize,
  useResizeObserver,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

import { ExportJsonFileListView, toFileSections } from './export_json_file_list';
import { ExportJsonPanel } from './export_json_panel';
import { buildExportJsonFilename } from './export_json_share_utils';
import type {
  DownloadExportJson,
  ExportJsonFileList,
  ExportJsonOpenInConsoleConfig,
  ExportJsonSharingData,
  PrepareExportJsonFunction,
} from './types';
import { usePreparedState } from './use_prepared_state';

const flyoutBodyCss = css`
  ${euiFullHeight()}
  .euiFlyoutBody__overflow {
    ${euiFullHeight()}
    min-height: 0;
  }

  .euiFlyoutBody__overflowContent {
    ${euiFullHeight()}
    min-height: 0;
  }
`;

type ExportJsonFlyoutContentProps<
  State extends object,
  PreparedState extends object,
> = ExportJsonSharingData<State> & {
  objectType: string;
  closeFlyout: () => void;
  dataTestSubjPrefix: string;
  downloadExportJson: DownloadExportJson;
  /** Consumer-owned controls rendered in the header row. */
  headerActions?: React.ReactNode;
  /** Consumer-owned content rendered below the header actions. */
  headerNotice?: React.ReactNode;
  isTechnicalPreview?: boolean;
  /** Builds the files to list beside a preview; with fewer than two files the flyout ignores the list. */
  getFileList?: (prepared: PreparedState) => ExportJsonFileList;
  openInConsole?: ExportJsonOpenInConsoleConfig;
  prepareExportJson: PrepareExportJsonFunction<State, PreparedState>;
  titleId?: string;
};

export const ExportJsonFlyoutContent = <
  State extends object,
  PreparedState extends object = State,
>({
  title,
  objectType,
  closeFlyout,
  dataTestSubjPrefix,
  downloadExportJson,
  getExportJson,
  headerActions,
  headerNotice,
  isTechnicalPreview = false,
  getFileList,
  openInConsole,
  prepareExportJson,
  titleId,
}: ExportJsonFlyoutContentProps<State, PreparedState>) => {
  const state = useMemo(() => getExportJson(), [getExportJson]);

  const { status, data, warnings, error, retry } = usePreparedState<State, PreparedState>({
    state,
    prepareExportJson,
  });

  const fileList = useMemo(() => {
    const list = status === 'success' && data !== undefined ? getFileList?.(data) : undefined;
    return list && list.files.length > 1 ? list : undefined;
  }, [data, getFileList, status]);
  const [selectedName, setSelectedName] = useState<string>();
  const sections = useMemo(() => (fileList ? toFileSections(fileList) : []), [fileList]);
  const files = fileList?.files ?? [];
  const selected =
    files.find(({ downloadName }) => downloadName === selectedName) ?? sections[0]?.files[0];

  const [isBannerDismissed, setIsBannerDismissed] = useState(false);
  const banner =
    fileList?.renderBanner && !isBannerDismissed
      ? fileList.renderBanner({ onDismiss: () => setIsBannerDismissed(true) })
      : undefined;

  // The files fill the scroll area minus the banner and body padding, so the body itself doesn't scroll.
  const [scrollArea, setScrollArea] = useState<HTMLDivElement | null>(null);
  const [bannerElement, setBannerElement] = useState<HTMLDivElement | null>(null);
  const { height: scrollAreaHeight } = useResizeObserver(scrollArea, 'height');
  const { height: bannerHeight } = useResizeObserver(bannerElement, 'height');
  const bodyPadding = parseFloat(useEuiPaddingSize('l') ?? '0');
  const bannerSpace = banner ? bannerHeight + bodyPadding : 0;
  const filesHeight =
    scrollAreaHeight > 0 ? Math.max(scrollAreaHeight - bannerSpace - 2 * bodyPadding, 120) : '65vh';

  const onDownload = useCallback(async () => {
    if (status !== 'success' || data === undefined) return;

    if (fileList) {
      if (fileList.document.isLoading) return;
      await downloadExportJson(fileList.document.downloadName, fileList.document.content);
    } else {
      const filename = buildExportJsonFilename(title, '.json');
      const content = JSON.stringify(data, null, 2);
      await downloadExportJson(filename, content);
    }
    closeFlyout();
  }, [closeFlyout, data, downloadExportJson, fileList, status, title]);

  return (
    <React.Fragment>
      <EuiFlyoutHeader hasBorder>
        <EuiTitle>
          <h2 id={titleId}>
            <FormattedMessage
              id="asCodeExport.exportJson.flyoutTitle"
              defaultMessage="Export {objectType} as {type}"
              values={{
                objectType,
                type: i18n.translate('asCodeExport.exportJson.label', {
                  defaultMessage: 'JSON',
                }),
              }}
            />
          </h2>
        </EuiTitle>
        {(isTechnicalPreview || headerActions) && (
          <>
            <EuiSpacer size="s" />
            <EuiFlexGroup justifyContent="spaceBetween">
              {isTechnicalPreview && (
                <EuiFlexItem grow={false}>
                  <EuiBetaBadge
                    label={i18n.translate('asCodeExport.exportJson.technicalPreviewBadgeLabel', {
                      defaultMessage: 'TECHNICAL PREVIEW',
                    })}
                    tooltipContent={i18n.translate(
                      'asCodeExport.exportJson.technicalPreviewBadgeTooltip',
                      {
                        defaultMessage:
                          'This functionality is in technical preview and may be changed or removed in a future release. Elastic will work to fix any issues, but features in technical preview are not subject to the support SLA of official GA features.',
                      }
                    )}
                    size="s"
                    data-test-subj={`${dataTestSubjPrefix}ExportJsonTechnicalPreviewBadge`}
                  />
                </EuiFlexItem>
              )}
              {headerActions && <EuiFlexItem grow={false}>{headerActions}</EuiFlexItem>}
            </EuiFlexGroup>
          </>
        )}

        {headerNotice && (
          <>
            <EuiSpacer size="s" />
            {headerNotice}
          </>
        )}
      </EuiFlyoutHeader>

      {fileList && selected ? (
        <EuiFlyoutBody
          data-test-subj="exportItemDetailsFlyoutBody"
          scrollContainerRef={setScrollArea}
          banner={banner ? <div ref={setBannerElement}>{banner}</div> : undefined}
        >
          <ExportJsonFileListView
            sections={sections}
            onIncludedChange={fileList.onIncludedChange}
            selected={selected}
            onSelect={setSelectedName}
            previewHeight={filesHeight}
            downloadExportJson={downloadExportJson}
            openInConsole={openInConsole}
            dataTestSubjPrefix={dataTestSubjPrefix}
          />
        </EuiFlyoutBody>
      ) : (
        <EuiFlyoutBody data-test-subj="exportItemDetailsFlyoutBody" css={flyoutBodyCss}>
          <EuiFlexGroup css={{ height: '100%' }} direction="column">
            <ExportJsonPanel
              dataTestSubjPrefix={dataTestSubjPrefix}
              status={status}
              data={data}
              warnings={warnings}
              error={error}
              onRetry={retry}
              openInConsole={openInConsole}
            />
          </EuiFlexGroup>
        </EuiFlyoutBody>
      )}

      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty data-test-subj="exportFlyoutCloseButton" onClick={closeFlyout}>
              <FormattedMessage
                id="asCodeExport.exportJson.closeFlyoutButtonLabel"
                defaultMessage="Close"
              />
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              onClick={onDownload}
              data-test-subj="generateReportButton"
              isLoading={fileList?.document.isLoading}
              disabled={status !== 'success' || data === undefined}
            >
              {i18n.translate('asCodeExport.exportJson.downloadButtonLabel', {
                defaultMessage: 'Download JSON',
              })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </React.Fragment>
  );
};
