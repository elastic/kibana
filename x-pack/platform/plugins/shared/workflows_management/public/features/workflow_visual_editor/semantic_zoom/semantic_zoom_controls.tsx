/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiToolTip } from '@elastic/eui';
import React from 'react';
import type { SemanticSourceKind } from './get_semantic_source';
import { SemanticZoomEnableButton } from './semantic_zoom_enable_button';
import type { SemanticZoom } from './use_semantic_zoom';

const BADGE_COLOR: Readonly<Record<SemanticSourceKind, string>> = {
  checking: 'hollow',
  rules: 'hollow',
  mixed: 'primary',
  model: 'success',
  error: 'warning',
};

/** The download button and a badge saying whether the on-device model or the rules tag the steps. */
export const SemanticZoomControls = ({ semanticZoom }: { semanticZoom: SemanticZoom }) => {
  const { model, source } = semanticZoom;
  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <SemanticZoomEnableButton model={model} />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiToolTip content={source.detail}>
          <EuiBadge
            color={BADGE_COLOR[source.kind]}
            tabIndex={0}
            data-test-subj="workflowSemanticZoomSource"
            data-source={source.kind}
          >
            {source.label}
          </EuiBadge>
        </EuiToolTip>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
