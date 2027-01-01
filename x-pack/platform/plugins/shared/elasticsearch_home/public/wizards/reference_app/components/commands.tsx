/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCodeBlock, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

const COPY_COMMANDS_ARIA_LABEL = i18n.translate(
  'xpack.elasticsearchHome.referenceAppWizard.copyCommandsAriaLabel',
  { defaultMessage: 'Copy commands' }
);

interface CommandsProps {
  description?: string;
  children: string;
  testSubj: string;
  copyAriaLabel?: string;
}

export const Commands = ({
  description,
  children,
  testSubj,
  copyAriaLabel = COPY_COMMANDS_ARIA_LABEL,
}: CommandsProps) => (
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
