/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo } from 'react';

import { EuiButtonEmpty } from '@elastic/eui';
import type { ExportJsonSharingData } from '@kbn/as-code-export-flyout-component';
import { i18n } from '@kbn/i18n';
import type { ExportShareParameters } from '@kbn/share-plugin/public';
import { useShareTypeContext } from '@kbn/share-plugin/public';

import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import { getExportJsonServices } from '../export_referenced_objects/export_referenced_objects_api';
import { DashboardExportJsonFlyout } from './flyout/dashboard_export_json_flyout';
import { DashboardStateExportJsonFlyout } from './flyout/dashboard_state_export_json_flyout';

const ExportJsonLabel: ExportShareParameters['label'] = ({ openFlyout }) => (
  <EuiButtonEmpty
    size="s"
    iconType="code"
    onClick={openFlyout}
    data-test-subj="exportMenuItem-JSON"
  >
    {i18n.translate('dashboard.exportJson.label', {
      defaultMessage: 'JSON',
    })}
  </EuiButtonEmpty>
);

export const exportJsonConfig: ExportShareParameters = {
  label: ExportJsonLabel,
  shouldRender: () => true,
  flyoutSizing: {
    size: 'm',
    maxWidth: 1000,
  },
  flyoutContent: ({ closeFlyout }) => <ExportDashboardJsonFlyout closeFlyout={closeFlyout} />,
};

const ExportDashboardJsonFlyout = ({ closeFlyout }: { closeFlyout: () => void }) => {
  const { objectType, objectTypeAlias, sharingData } = useShareTypeContext(
    'integration',
    'exportDerivatives'
  );
  const { title, getExportJson } = sharingData as unknown as ExportJsonSharingData<DashboardState>;
  const { downloadExportJson, canOpenInConsole, useConsoleUrl } = getExportJsonServices();

  return (
    <DashboardStateExportJsonFlyout
      title={title}
      objectType={objectTypeAlias ?? objectType.toLocaleLowerCase()}
      getExportJson={getExportJson}
      closeFlyout={closeFlyout}
      downloadExportJson={downloadExportJson}
      canOpenInConsole={canOpenInConsole}
      useConsoleUrl={useConsoleUrl}
    />
  );
};

const ExportDashboardJsonFilesFlyout = ({ closeFlyout }: { closeFlyout: () => void }) => {
  const { objectId, isDirty, sharingData } = useShareTypeContext(
    'integration',
    'exportDerivatives'
  );
  const { title, getExportJson } = sharingData as unknown as ExportJsonSharingData<DashboardState>;
  const dashboardIds = useMemo(() => (objectId ? [objectId] : []), [objectId]);

  return (
    <DashboardExportJsonFlyout
      {...getExportJsonServices()}
      title={title}
      dashboardIds={dashboardIds}
      hasUnsavedChanges={isDirty}
      neverSaved={objectId ? undefined : { getExportJson }}
      closeFlyout={closeFlyout}
    />
  );
};

/** Export → JSON while referenced objects can be exported: every file of the export, at a wider size. */
export const exportJsonFilesConfig: ExportShareParameters = {
  label: ExportJsonLabel,
  shouldRender: () => true,
  flyoutSizing: { size: 'l' },
  flyoutContent: ({ closeFlyout }) => <ExportDashboardJsonFilesFlyout closeFlyout={closeFlyout} />,
};
