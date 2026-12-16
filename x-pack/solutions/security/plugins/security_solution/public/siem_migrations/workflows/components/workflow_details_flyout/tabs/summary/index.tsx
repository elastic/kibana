/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import { MigrationTranslationResult } from '../../../../../../../common/siem_migrations/constants';
import type { WorkflowMigrationWorkflow } from '../../../../../../../common/siem_migrations/model/workflow_migration.gen';
import { SummaryTabBase } from '../../../../../common/components/details_flyout/tabs/summary';
import * as i18n from '../../../../../common/components/details_flyout/translation';

interface SummaryTabProps {
  migrationWorkflow: WorkflowMigrationWorkflow;
}

export const SummaryTab: React.FC<SummaryTabProps> = React.memo(({ migrationWorkflow }) => {
  const getEventDetails = useCallback(
    () =>
      migrationWorkflow.translation_result === MigrationTranslationResult.UNTRANSLATABLE
        ? i18n.COMMENT_EVENT_UNTRANSLATABLE
        : i18n.COMMENT_EVENT_TRANSLATED,
    [migrationWorkflow.translation_result]
  );

  return (
    <div
      css={{
        overflowWrap: 'anywhere',
        // EUI displays Markdown tables as blocks, which disables fixed column sizing.
        '& table.euiMarkdownFormat__table': {
          display: 'table',
          tableLayout: 'fixed',
          width: '100%',
          // The last cell in each action-to-step mapping row is the Status column.
          '& td:last-child': { paddingInline: '0.25em' },
        },
      }}
    >
      <SummaryTabBase comments={migrationWorkflow.comments} getEventDetails={getEventDetails} />
    </div>
  );
});
SummaryTab.displayName = 'SummaryTab';
