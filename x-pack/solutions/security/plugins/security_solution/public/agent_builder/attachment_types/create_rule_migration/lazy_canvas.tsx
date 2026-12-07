/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiPanel } from '@elastic/eui';
import {
  SecurityReduxEmbeddedProvider,
  type SecurityCanvasEmbeddedBundle,
} from '../../components/security_redux_embedded_provider';
import {
  CreateRuleMigrationCanvasContent,
  type CreateRuleMigrationCanvasContentProps,
} from './create_rule_migration_canvas_content';

interface LazyCanvasProps extends CreateRuleMigrationCanvasContentProps {
  resolveSecurityCanvasContext: () => Promise<SecurityCanvasEmbeddedBundle>;
}

export const CreateRuleMigrationCanvas: React.FC<LazyCanvasProps> = ({
  resolveSecurityCanvasContext,
  ...props
}) => (
  <SecurityReduxEmbeddedProvider resolveCanvasContext={resolveSecurityCanvasContext}>
    {/* The canvas body has no padding of its own; each attachment adds it. */}
    <EuiPanel hasShadow={false} hasBorder={false} paddingSize="m">
      <CreateRuleMigrationCanvasContent {...props} />
    </EuiPanel>
  </SecurityReduxEmbeddedProvider>
);
