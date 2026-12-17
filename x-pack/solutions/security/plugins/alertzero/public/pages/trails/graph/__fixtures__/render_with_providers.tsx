/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { of } from 'rxjs';
import { EuiProvider } from '@elastic/eui';
import { coreMock } from '@kbn/core/public/mocks';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { WorkflowsManagementUiActions } from '@kbn/workflows/common/privileges';

interface RenderOptions {
  showManagedWorkflows?: boolean;
  canReadManagedExecutions?: boolean;
}

/** Renders with the providers the trail cards need and a `getUrlForApp` that echoes its input. */
export const renderWithProviders = (
  ui: React.ReactElement,
  { showManagedWorkflows = true, canReadManagedExecutions = true }: RenderOptions = {}
): RenderResult & { core: ReturnType<typeof coreMock.createStart> } => {
  const core = coreMock.createStart();
  core.application.getUrlForApp.mockImplementation(
    (appId: string, options?: { deepLinkId?: string; path?: string }) =>
      `/app/${appId}${options?.deepLinkId ? `/${options.deepLinkId}` : ''}${options?.path ?? ''}`
  );
  core.settings.client.get.mockReturnValue(showManagedWorkflows);
  core.settings.client.get$.mockReturnValue(of(showManagedWorkflows));
  core.application.capabilities = {
    ...core.application.capabilities,
    workflowsManagement: {
      [WorkflowsManagementUiActions.readManagedExecution]: canReadManagedExecutions,
    },
  };

  const wrap = (element: React.ReactNode) => (
    <KibanaContextProvider services={core}>
      <I18nProvider>
        <EuiProvider>{element}</EuiProvider>
      </I18nProvider>
    </KibanaContextProvider>
  );

  const utils = render(wrap(ui));
  // A re-render keeps the providers: `rerender` of the testing library would replace them with the new element.
  return { ...utils, rerender: (next) => utils.rerender(wrap(next)), core };
};
