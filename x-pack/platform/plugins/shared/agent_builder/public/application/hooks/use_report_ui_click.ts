/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { AGENT_BUILDER_EVENT_TYPES, type ReportUiClickParams } from '@kbn/agent-builder-common';
import { useKibana } from './use_kibana';

/** Returns a reporter of `agent_builder_ui_click` events. */
export const useReportUiClick = (): ((params: ReportUiClickParams) => void) => {
  const {
    services: { analytics },
  } = useKibana();

  return useCallback(
    (params: ReportUiClickParams) => {
      analytics.reportEvent(AGENT_BUILDER_EVENT_TYPES.UiClick, params);
    },
    [analytics]
  );
};
