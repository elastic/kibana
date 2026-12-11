/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { DocLinksStart } from '@kbn/core/public';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { CreateRuleMigrationInlineContent } from './create_rule_migration_inline_content';

interface LazyInlineProps {
  docLinks: DocLinksStart;
  migrationId?: string;
}

/** Only `docLinks` is needed (`MigrationsReadMore`), so the Security store is not started. */
export const CreateRuleMigrationInline: React.FC<LazyInlineProps> = ({ docLinks, migrationId }) => (
  <KibanaContextProvider services={{ docLinks }}>
    <CreateRuleMigrationInlineContent migrationId={migrationId} />
  </KibanaContextProvider>
);
