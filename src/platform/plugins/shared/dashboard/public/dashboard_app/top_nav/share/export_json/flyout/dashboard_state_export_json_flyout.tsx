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

import { ExportJsonFlyoutContent, type UseConsoleUrl } from '@kbn/as-code-export-flyout-component';
import type { DashboardState } from '@kbn/as-code-dashboard-schema';

import { DASHBOARD_API_PATH } from '../../../../../../common/constants';
import type { DashboardSanitizeResponseBody } from '../../../../../../server';
import { sanitizeDashboard } from '../sanitize_dashboard';

/** GA Export → JSON: the on-screen dashboard state as one file, opened in Console as a create. */
export const DashboardStateExportJsonFlyout = ({
  title,
  objectType,
  getExportJson,
  closeFlyout,
  downloadExportJson,
  canOpenInConsole,
  useConsoleUrl,
  headerNotice,
  isTechnicalPreview,
  titleId,
}: {
  title: string;
  objectType: string;
  getExportJson: () => DashboardState;
  closeFlyout: () => void;
  downloadExportJson: (filename: string, content: string) => void;
  canOpenInConsole: boolean;
  useConsoleUrl?: UseConsoleUrl;
  headerNotice?: ReactNode;
  isTechnicalPreview?: boolean;
  titleId?: string;
}) => (
  <ExportJsonFlyoutContent<DashboardState, DashboardSanitizeResponseBody['data']>
    title={title}
    objectType={objectType}
    closeFlyout={closeFlyout}
    dataTestSubjPrefix="dashboard"
    downloadExportJson={downloadExportJson}
    getExportJson={getExportJson}
    prepareExportJson={sanitizeDashboard}
    headerNotice={headerNotice}
    isTechnicalPreview={isTechnicalPreview}
    openInConsole={{
      canShow: canOpenInConsole,
      getRequest: (jsonValue) => `POST kbn:${DASHBOARD_API_PATH}\n${jsonValue}`,
      useUrl: useConsoleUrl,
    }}
    titleId={titleId}
  />
);
