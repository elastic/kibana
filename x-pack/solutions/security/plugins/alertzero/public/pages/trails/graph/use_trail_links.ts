/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { CoreStart } from '@kbn/core/public';
import { SECURITY_APP_ID, SecurityPageName } from '@kbn/deeplinks-security';
import { WORKFLOWS_APP_ID } from '@kbn/deeplinks-workflows';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { useOpenInChat } from '@kbn/agentic-investigations-plugin/public';
import { TRAIL_BATCH_WORKFLOW_ID } from '@kbn/alertzero-common';
import type { TrailNode } from '@kbn/alertzero-common';
import {
  MAX_ALERTS_PAGE_PATH_LENGTH,
  buildAlertsPagePath,
} from '@kbn/securitysolution-alerts-page-url';
import { useShowManagedWorkflowsSetting, useWorkflowsCapabilities } from '@kbn/workflows-ui';

export interface TrailLinks {
  /** A link the UI builds for the node; `undefined` when it has none. */
  getNodeHref: (node: TrailNode) => string | undefined;
  /** The Alerts page showing the given alerts, or `undefined` for none or too many for a URL. */
  getAlertsHref: (alertIds: readonly string[], createdAt?: string) => string | undefined;
}

/**
 * Builds the links of a trail with the application's own URL helpers. A link whose id is empty, or
 * whose target the user cannot open, is left out instead of pointing at a page that is not there.
 */
export const useTrailLinks = (): TrailLinks => {
  const {
    services: { application },
  } = useKibana<CoreStart>();
  const showManagedWorkflows = useShowManagedWorkflowsSetting();
  const { canReadManagedWorkflowExecution } = useWorkflowsCapabilities();
  const { getChatHref } = useOpenInChat();
  const canOpenExecutions = showManagedWorkflows && canReadManagedWorkflowExecution;

  return useMemo(() => {
    const getUrl = (...args: Parameters<CoreStart['application']['getUrlForApp']>) => {
      try {
        return application.getUrlForApp(...args) || undefined;
      } catch {
        return undefined;
      }
    };

    const getExecutionHref = (workflowId: string, executionId: string): string | undefined =>
      canOpenExecutions && executionId
        ? getUrl(WORKFLOWS_APP_ID, {
            path: `/${encodeURIComponent(
              workflowId
            )}?tab=executions&executionId=${encodeURIComponent(executionId)}`,
          })
        : undefined;

    // The Security rule details page, `/rules/id/<ruleId>`.
    const getRuleHref = (ruleId: string | undefined): string | undefined =>
      ruleId
        ? getUrl(SECURITY_APP_ID, {
            deepLinkId: SecurityPageName.rules,
            path: `/id/${encodeURIComponent(ruleId)}`,
          })
        : undefined;

    const getNodeHref = (node: TrailNode): string | undefined => {
      // An unavailable node has nothing to open.
      if (node.status === 'unavailable') return undefined;

      switch (node.type) {
        case 'triage_batch':
          return getExecutionHref(TRAIL_BATCH_WORKFLOW_ID, node.details.executionId);
        case 'review': {
          // The run is of whatever workflow its document says; without one there is no page to open.
          const { workflowId, executionId } = node.details;
          return workflowId ? getExecutionHref(workflowId, executionId) : undefined;
        }
        case 'proposal_creation':
          return getExecutionHref(node.details.workflowId, node.details.executionId);
        case 'investigation':
          return getChatHref(node.details.conversationId);
        case 'detection_rule':
          return getRuleHref(node.details.ruleId);
        default:
          return undefined;
      }
    };

    const getAlertsHref = (
      alertIds: readonly string[],
      createdAt: string = new Date().toISOString()
    ): string | undefined => {
      if (alertIds.length === 0) return undefined;
      const path = buildAlertsPagePath(alertIds, createdAt);
      if (path.length > MAX_ALERTS_PAGE_PATH_LENGTH) return undefined;
      return getUrl(SECURITY_APP_ID, { deepLinkId: SecurityPageName.alerts, path });
    };

    return { getNodeHref, getAlertsHref };
  }, [application, canOpenExecutions, getChatHref]);
};
