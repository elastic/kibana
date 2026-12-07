/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCodeBlock, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { ReferenceAppDemo } from './demo_cards';

const COPY_COMMANDS_ARIA_LABEL = i18n.translate(
  'xpack.elasticsearchHome.referenceAppWizard.copyCommandsAriaLabel',
  { defaultMessage: 'Copy commands' }
);

export const Commands = ({
  description,
  children,
  testSubj,
  copyAriaLabel = COPY_COMMANDS_ARIA_LABEL,
}: {
  description?: string;
  children: string;
  testSubj: string;
  copyAriaLabel?: string;
}) => (
  <>
    {description && (
      <>
        <EuiText size="s">
          <p>{description}</p>
        </EuiText>
        <EuiSpacer size="s" />
      </>
    )}
    <EuiCodeBlock
      language="bash"
      isCopyable
      fontSize="m"
      paddingSize="m"
      copyAriaLabel={copyAriaLabel}
      data-test-subj={testSubj}
    >
      {children}
    </EuiCodeBlock>
  </>
);

export const DemoCommands = ({ demo }: { demo: ReferenceAppDemo }) => (
  <Commands testSubj="elasticsearchHomeReferenceAppSetupCommands">
    {[`cd ${demo.directory}`, 'npm install', 'npm run setup', 'npm run dev'].join('\n')}
  </Commands>
);
