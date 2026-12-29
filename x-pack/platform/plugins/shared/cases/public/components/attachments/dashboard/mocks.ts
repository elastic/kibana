/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiThemeComputed } from '@elastic/eui';
import { allCasesPermissions } from '../../../common/mock';
import { basicCase } from '../../../containers/mock';
import type { DashboardViewProps } from './dashboard_embed_attachment';

export const dashboardViewProps: DashboardViewProps = {
  attachmentId: 'dashboard-1',
  savedObjectId: 'attachment-1',
  metadata: { title: 'Dashboard', soType: 'dashboard' },
  createdBy: { username: 'elastic', fullName: null, email: null, profileUid: undefined },
  version: '1',
  caseData: { title: basicCase.title, id: basicCase.id },
  permissions: allCasesPermissions(),
  rowContext: {
    appId: 'cases',
    manageMarkdownEditIds: [],
    selectedOutlineCommentId: '',
    loadingCommentIds: [],
    euiTheme: {} as EuiThemeComputed<{}>,
  },
};
