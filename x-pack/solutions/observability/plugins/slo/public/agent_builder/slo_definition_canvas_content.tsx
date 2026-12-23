/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiCodeBlock, EuiFlexGroup, EuiFlexItem, EuiPanel, EuiTitle } from '@elastic/eui';
import type { AttachmentRenderProps } from '@kbn/agent-builder-browser/attachments';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { SloDefinitionPreviewChart } from './slo_definition_preview_chart';
import { SloDefinitionSummary } from './slo_definition_summary';
import type { SloDefinitionAttachment } from './types';

export function SloDefinitionCanvasContent({
  attachment,
}: AttachmentRenderProps<SloDefinitionAttachment>) {
  const { definition } = attachment.data;

  return (
    <EuiPanel paddingSize="m" hasShadow={false} hasBorder={false}>
      <EuiFlexGroup direction="column" gutterSize="l" data-test-subj="sloDefinitionCanvasContent">
        <EuiFlexItem grow={false}>
          <SloDefinitionSummary definition={definition} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <SloDefinitionPreviewChart definition={definition} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup direction="column" gutterSize="s">
            <EuiFlexItem grow={false}>
              <EuiTitle size="xxs">
                <h4>
                  {i18n.translate('xpack.slo.agentBuilder.sloDefinition.canvas.definitionTitle', {
                    defaultMessage: 'Definition',
                  })}
                </h4>
              </EuiTitle>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiCodeBlock language="json" fontSize="s" paddingSize="m" isCopyable>
                {JSON.stringify(definition, null, 2)}
              </EuiCodeBlock>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
}
