/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiPanel } from '@elastic/eui';
import React from 'react';
import { ResolvedSloDefinition } from './resolved_slo_definition';
import { SloDefinitionPreviewChart } from './slo_definition_preview_chart';
import { SloDefinitionSummary } from './slo_definition_summary';
import {
  useRedrawHeaderOnceSaved,
  type SloDefinitionContentProps,
} from './use_redraw_header_once_saved';

// eslint-disable-next-line import/no-default-export
export default function SloDefinitionInlineContent(props: SloDefinitionContentProps) {
  const { attachment } = props;
  useRedrawHeaderOnceSaved(props);

  return (
    <EuiPanel
      color="transparent"
      hasShadow={false}
      paddingSize="m"
      data-test-subj="sloDefinitionInlineContent"
    >
      <ResolvedSloDefinition attachment={attachment}>
        {(definition) => (
          <EuiFlexGroup direction="column" gutterSize="m">
            <EuiFlexItem grow={false}>
              <SloDefinitionSummary definition={definition} />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <SloDefinitionPreviewChart definition={definition} />
            </EuiFlexItem>
          </EuiFlexGroup>
        )}
      </ResolvedSloDefinition>
    </EuiPanel>
  );
}
