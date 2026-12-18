/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { KbnSuccessCallout } from '@kbn/ui-callout';
import { UploadRulesSectionPanel } from '../../../onboarding/components/onboarding_body/cards/siem_migrations/start_migration/rules/upload_rules_panel';
import * as i18n from './translations';

export const CreateRuleMigrationInlineContent = React.memo<{ migrationId?: string }>(
  ({ migrationId }) =>
    migrationId ? (
      <KbnSuccessCallout
        announceOnMount
        size="s"
        title={i18n.MIGRATION_CREATED}
        data-test-subj="createRuleMigrationCardCreated"
      />
    ) : (
      <UploadRulesSectionPanel hideButton description={i18n.CARD_DESCRIPTION} />
    )
);
CreateRuleMigrationInlineContent.displayName = 'CreateRuleMigrationInlineContent';
