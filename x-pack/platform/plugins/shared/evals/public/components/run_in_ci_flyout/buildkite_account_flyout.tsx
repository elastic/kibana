/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonEmpty,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { BuildkiteTokenPanel } from './buildkite_token_panel';
import { runInCiStrings } from './translations';

/** Connects, replaces or removes the user's Buildkite token without starting a run. */
export const BuildkiteAccountFlyout: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const titleId = useGeneratedHtmlId({ prefix: 'evalsBuildkiteAccountTitle' });

  return (
    <EuiFlyout
      onClose={onClose}
      size="m"
      ownFocus
      aria-labelledby={titleId}
      data-test-subj="evalsBuildkiteAccountFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={titleId}>{runInCiStrings.accountFlyoutTitle}</h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiText size="s" color="subdued">
          <p>{runInCiStrings.accountFlyoutDescription}</p>
        </EuiText>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <BuildkiteTokenPanel onConnected={onClose} />
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiButtonEmpty onClick={onClose}>{runInCiStrings.closeButton}</EuiButtonEmpty>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
};
