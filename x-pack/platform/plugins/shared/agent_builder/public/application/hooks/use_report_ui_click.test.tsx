/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { AGENT_BUILDER_EVENT_TYPES, AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { useKibana } from './use_kibana';
import { useReportUiClick } from './use_report_ui_click';

jest.mock('./use_kibana', () => ({ useKibana: jest.fn() }));

describe('useReportUiClick', () => {
  it('reports the click as an agent_builder_ui_click event', () => {
    const reportEvent = jest.fn();
    jest.mocked(useKibana).mockReturnValue({
      services: { analytics: { reportEvent } },
    } as unknown as ReturnType<typeof useKibana>);
    const { result } = renderHook(() => useReportUiClick());

    result.current({
      ebt_element: AGENT_BUILDER_UI_EBT.element.sidebar,
      ebt_action: AGENT_BUILDER_UI_EBT.action.threads.THREAD_SIDEBAR_OPEN,
      element_kind: 'link',
    });

    expect(reportEvent).toHaveBeenCalledWith(AGENT_BUILDER_EVENT_TYPES.UiClick, {
      ebt_element: 'agentBuilder.sidebar',
      ebt_action: 'thread_sidebar_open',
      element_kind: 'link',
    });
  });
});
