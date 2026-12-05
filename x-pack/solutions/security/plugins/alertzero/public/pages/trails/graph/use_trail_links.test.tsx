/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook } from '@testing-library/react';
import { of } from 'rxjs';
import { coreMock } from '@kbn/core/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { WorkflowsManagementUiActions } from '@kbn/workflows/common/privileges';
import type { TrailNode } from '@kbn/alertzero-common';
import { batchNode, ruleNode } from './__fixtures__/trail_fixtures';
import { useTrailLinks } from './use_trail_links';

interface HookOptions {
  showManagedWorkflows?: boolean;
  canReadManagedExecutions?: boolean;
  getUrlForApp?: (appId: string, options?: { deepLinkId?: string; path?: string }) => string;
}

const echoUrl = (appId: string, options?: { deepLinkId?: string; path?: string }) =>
  `/app/${appId}${options?.deepLinkId ? `/${options.deepLinkId}` : ''}${options?.path ?? ''}`;

const renderLinks = ({
  showManagedWorkflows = true,
  canReadManagedExecutions = true,
  getUrlForApp = echoUrl,
}: HookOptions = {}) => {
  const core = coreMock.createStart();
  core.application.getUrlForApp.mockImplementation(getUrlForApp);
  core.settings.client.get.mockReturnValue(showManagedWorkflows);
  core.settings.client.get$.mockReturnValue(of(showManagedWorkflows));
  core.application.capabilities = {
    ...core.application.capabilities,
    workflowsManagement: {
      [WorkflowsManagementUiActions.readManagedExecution]: canReadManagedExecutions,
    },
  };
  const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <KibanaContextProvider services={core}>{children}</KibanaContextProvider>
  );
  return renderHook(() => useTrailLinks(), { wrapper }).result.current;
};

const BATCH_WORKFLOW_ID = 'system-security-floor-alert-triage-batch';

describe('use_trail_links', () => {
  describe('getRuleHref', () => {
    it('links the Security rule details page, encoding the id', () => {
      const { getRuleHref } = renderLinks();

      expect(getRuleHref('rule-1')).toBe('/app/securitySolutionUI/rules/id/rule-1');
      expect(getRuleHref('rule/1')).toBe('/app/securitySolutionUI/rules/id/rule%2F1');
    });

    it.each([undefined, ''])('is undefined without a rule id (%p)', (ruleId) => {
      expect(renderLinks().getRuleHref(ruleId)).toBeUndefined();
    });

    it('is undefined when the application cannot build the URL', () => {
      const { getRuleHref } = renderLinks({
        getUrlForApp: () => {
          throw new Error('unknown app');
        },
      });

      expect(getRuleHref('rule-1')).toBeUndefined();
    });

    it('is the href getNodeHref gives the detection rule node', () => {
      const { getRuleHref, getNodeHref } = renderLinks();

      expect(getRuleHref('rule-1')).toBe(getNodeHref(ruleNode()));
    });

    it('does not depend on the workflow capabilities, as for the rule node', () => {
      const links = renderLinks({ showManagedWorkflows: false, canReadManagedExecutions: false });

      expect(links.getRuleHref('rule-1')).toBe('/app/securitySolutionUI/rules/id/rule-1');
      expect(links.getNodeHref(ruleNode())).toBe(links.getRuleHref('rule-1'));
    });
  });

  describe('getRunHref', () => {
    it('links the workflow execution, encoding both ids', () => {
      const { getRunHref } = renderLinks();

      expect(getRunHref(BATCH_WORKFLOW_ID, 'batch-exec-1')).toBe(
        `/app/workflows/${BATCH_WORKFLOW_ID}?tab=executions&executionId=batch-exec-1`
      );
      expect(getRunHref('wf id', 'exec/1')).toBe(
        '/app/workflows/wf%20id?tab=executions&executionId=exec%2F1'
      );
    });

    it('is the href getNodeHref gives the triage run node', () => {
      const { getRunHref, getNodeHref } = renderLinks();
      const node = batchNode();

      expect(getRunHref(node.details.workflowId, node.details.executionId)).toBe(getNodeHref(node));
    });

    it.each<[string, string, string]>([
      ['no execution id', BATCH_WORKFLOW_ID, ''],
      ['no workflow id', '', 'batch-exec-1'],
    ])('is undefined with %s', (_case, workflowId, executionId) => {
      expect(renderLinks().getRunHref(workflowId, executionId)).toBeUndefined();
    });

    it.each<[string, HookOptions]>([
      ['managed workflows are hidden', { showManagedWorkflows: false }],
      ['the user cannot read managed executions', { canReadManagedExecutions: false }],
    ])('is undefined when %s, as for the triage run node', (_case, options) => {
      const links = renderLinks(options);
      const node: TrailNode = batchNode();

      expect(links.getRunHref(BATCH_WORKFLOW_ID, 'batch-exec-1')).toBeUndefined();
      expect(links.getNodeHref(node)).toBeUndefined();
    });

    it('is undefined when the application cannot build the URL', () => {
      const { getRunHref } = renderLinks({
        getUrlForApp: () => {
          throw new Error('unknown app');
        },
      });

      expect(getRunHref(BATCH_WORKFLOW_ID, 'batch-exec-1')).toBeUndefined();
    });
  });
});
