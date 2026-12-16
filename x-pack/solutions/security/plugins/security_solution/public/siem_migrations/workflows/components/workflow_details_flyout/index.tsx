/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiSpacer,
  EuiTabbedContent,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
  type EuiFlyoutProps,
  type EuiTabbedContentTab,
} from '@elastic/eui';
import { WorkflowYamlPreview, WorkflowsUiServicesProvider } from '@kbn/workflows-ui';
import { SiemMigrationStatus } from '../../../../../common/siem_migrations/constants';
import type { WorkflowMigrationWorkflow } from '../../../../../common/siem_migrations/model/workflow_migration.gen';
import {
  CLOSE_BUTTON_LABEL,
  SUMMARY_TAB_LABEL,
} from '../../../common/components/details_flyout/translation';
import { TabContentPadding } from '../../../common/components/details_flyout/utils';
import { StatusBadge } from '../../../common/components/status_badge';
import { useKibana } from '../../../../common/lib/kibana';
import type { FlyoutPrevNextNavigation } from '../../../../common/flyout_prev_next_nav';
import { FlyoutPrevNextNav } from '../../../../common/flyout_prev_next_nav';
import { UpdatedByLabel } from '../../../common/components/updated_by_label';
import { SummaryTab } from './tabs/summary';
import * as i18n from './translations';

export interface WorkflowMigrationDetailsFlyoutProps {
  migrationWorkflow: WorkflowMigrationWorkflow;
  closeFlyout: () => void;
  /** Goes to the previous and the next workflow of the table */
  navigation: FlyoutPrevNextNavigation;
  size?: EuiFlyoutProps['size'];
}

const TRANSLATION_TAB_ID = 'translation';
const SUMMARY_TAB_ID = 'summary';

// Keep the tabs or translation status above the scrollable content.
const previewStyles = css`
  height: 100%;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
`;

export const WorkflowMigrationDetailsFlyout = React.memo(function WorkflowMigrationDetailsFlyout({
  migrationWorkflow,
  closeFlyout,
  navigation,
  size,
}: WorkflowMigrationDetailsFlyoutProps) {
  const { workflowsExtensions, triggersActionsUi } = useKibana().services;
  const tabs = useMemo(() => {
    const workflow = migrationWorkflow.elastic_workflow;
    const items: EuiTabbedContentTab[] = [];
    if (workflow?.yaml) {
      items.push({
        id: TRANSLATION_TAB_ID,
        name: i18n.TRANSLATION_TAB_LABEL,
        'data-test-subj': 'tabTranslation',
        content: (
          <div css={previewStyles}>
            <div>
              <EuiSpacer size="m" />
              <StatusBadge
                isInstalled={Boolean(workflow.id)}
                isFailed={migrationWorkflow.status === SiemMigrationStatus.FAILED}
                translationResult={migrationWorkflow.translation_result}
              />
              <EuiSpacer size="s" />
            </div>
            <WorkflowsUiServicesProvider services={{ workflowsExtensions, triggersActionsUi }}>
              <div
                css={({ euiTheme }) => ({ backgroundColor: euiTheme.colors.backgroundBaseSubdued })}
              >
                <WorkflowYamlPreview key={migrationWorkflow.id} yaml={workflow.yaml} />
              </div>
            </WorkflowsUiServicesProvider>
          </div>
        ),
      });
    }
    items.push({
      id: SUMMARY_TAB_ID,
      name: SUMMARY_TAB_LABEL,
      'data-test-subj': 'tabSummary',
      content: (
        <div
          key={migrationWorkflow.id}
          className="eui-yScroll"
          role="region"
          aria-label={SUMMARY_TAB_LABEL}
          tabIndex={0}
        >
          <TabContentPadding>
            <SummaryTab migrationWorkflow={migrationWorkflow} />
          </TabContentPadding>
        </div>
      ),
    });
    return items;
  }, [migrationWorkflow, workflowsExtensions, triggersActionsUi]);

  const [selectedTabId, setSelectedTabId] = useState<string>(TRANSLATION_TAB_ID);
  const selectedTab = tabs.find((tab) => tab.id === selectedTabId) ?? tabs[0];
  const onTabClick = useCallback((tab: EuiTabbedContentTab) => setSelectedTabId(tab.id), []);

  const description =
    migrationWorkflow.elastic_workflow?.description ??
    migrationWorkflow.original_workflow.description;

  const titleId = useGeneratedHtmlId({ prefix: 'migrationWorkflowsFlyoutTitle' });

  return (
    <EuiFlyout
      size={size}
      onClose={closeFlyout}
      paddingSize="l"
      key="migration-workflow-flyout"
      aria-labelledby={titleId}
      data-test-subj="workflowDetailsFlyout"
    >
      <EuiFlyoutHeader>
        <EuiSpacer size="s" />
        <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center" direction="row">
          <EuiFlexItem grow={false}>
            <FlyoutPrevNextNav navigation={navigation} isDisabled={false} />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiTitle size="m" data-test-subj="detailsFlyoutTitle">
              <h2 id={titleId}>
                {migrationWorkflow.elastic_workflow?.title ||
                  migrationWorkflow.original_workflow.title}
              </h2>
            </EuiTitle>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="s" />
        <UpdatedByLabel
          updatedBy={migrationWorkflow.updated_by ?? migrationWorkflow.created_by}
          updatedAt={migrationWorkflow.updated_at ?? migrationWorkflow['@timestamp']}
        />
        {description && (
          <>
            <EuiSpacer size="s" />
            <EuiText size="s" color="subdued" data-test-subj="detailsFlyoutDescription">
              <p>{description}</p>
            </EuiText>
          </>
        )}
      </EuiFlyoutHeader>
      <EuiFlyoutBody
        scrollableTabIndex={-1}
        css={({ euiTheme }) => ({
          // Leave room for tabs, status and content even under a long description.
          minBlockSize: `calc(2 * (var(--euiFlyoutBodyPadding, 0px) + ${euiTheme.size.xxl}) + 1lh)`,
          '.euiFlyoutBody__overflowContent': { height: '100%' },
        })}
      >
        <EuiTabbedContent
          css={previewStyles}
          tabs={tabs}
          selectedTab={selectedTab}
          onTabClick={onTabClick}
        />
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              onClick={closeFlyout}
              flush="left"
              data-test-subj="detailsFlyoutCloseButton"
            >
              {CLOSE_BUTTON_LABEL}
            </EuiButtonEmpty>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
});
