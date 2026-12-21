/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { useApplicationCapabilities } from '../../../common/lib/kibana';
import type { DashboardViewProps } from './dashboard_embed_attachment';
import * as i18n from './translations';

const DashboardEmbedAttachmentLazy = React.lazy(async () => {
  const { DashboardEmbedAttachment } = await import('./dashboard_embed_attachment');
  return { default: DashboardEmbedAttachment };
});

/**
 * Checks Dashboards privileges before loading the embed, so users without them don't download it.
 */
export const DashboardChildren: React.FC<DashboardViewProps> = (props) => {
  const {
    dashboard: { read: canReadDashboards },
  } = useApplicationCapabilities();

  if (!canReadDashboards) {
    return (
      <KbnInfoCallout
        announceOnMount
        size="s"
        title={i18n.NO_DASHBOARD_PRIVILEGES_TITLE}
        text={i18n.NO_DASHBOARD_PRIVILEGES_TEXT}
        data-test-subj="cases-dashboard-embed-no-privileges"
      />
    );
  }
  return <DashboardEmbedAttachmentLazy {...props} />;
};
DashboardChildren.displayName = 'DashboardChildren';
