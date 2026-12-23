/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiCodeBlock,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiTitle,
} from '@elastic/eui';
import type { AttachmentRenderProps } from '@kbn/agent-builder-browser/attachments';
import { i18n } from '@kbn/i18n';
import React from 'react';
import type { SloDefinitionAttachment } from '../../common/agent_builder/slo_definition_attachment';
import { ResolvedSloDefinition } from './resolved_slo_definition';
import { SloDefinitionPreviewChart } from './slo_definition_preview_chart';
import { SloDefinitionSummary } from './slo_definition_summary';

// eslint-disable-next-line import/no-default-export
export default function SloDefinitionCanvasContent({
  attachment,
}: AttachmentRenderProps<SloDefinitionAttachment>) {
  return (
    <EuiPanel paddingSize="m" hasShadow={false} hasBorder={false}>
      <ResolvedSloDefinition attachment={attachment}>
        {(definition) => (
          <EuiFlexGroup
            direction="column"
            gutterSize="l"
            data-test-subj="sloDefinitionCanvasContent"
          >
            <EuiFlexItem grow={false}>
              <SloDefinitionSummary definition={definition} />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <SloDefinitionPreviewChart definition={definition} />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiTitle size="xxs">
                <h4>
                  {i18n.translate('xpack.slo.agentBuilder.sloDefinition.canvas.definitionTitle', {
                    defaultMessage: 'Definition',
                  })}
                </h4>
              </EuiTitle>
              <EuiSpacer size="s" />
              <EuiCodeBlock language="json" fontSize="s" paddingSize="m" isCopyable>
                {JSON.stringify(definition, null, 2)}
              </EuiCodeBlock>
            </EuiFlexItem>
          </EuiFlexGroup>
        )}
      </ResolvedSloDefinition>
    </EuiPanel>
  );
}
