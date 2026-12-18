/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { ReactNode } from 'react';
import { EuiHorizontalRule, EuiPanel, EuiSpacer, EuiText } from '@elastic/eui';
import type { Language } from '../../code_examples/languages';
import { fillSnippet } from '../../utils/code_snippets';
import { RequestExample } from '../request_example';
import type { RequestView } from '../request_example';

interface GuidedApiRequestExampleProps {
  description: ReactNode;
  code: Record<Language, string>;
  api: string;
  elasticsearchUrl: string;
  footer?: ReactNode;
  testSubjPrefix: string;
  telemetryPrefix: string;
}

export const GuidedApiRequestExample = ({
  description,
  code,
  api,
  elasticsearchUrl,
  footer,
  testSubjPrefix,
  telemetryPrefix,
}: GuidedApiRequestExampleProps) => {
  const [view, setView] = useState<RequestView>('api');

  return (
    <>
      <EuiText size="s">
        <p>{description}</p>
      </EuiText>
      <EuiSpacer size="m" />
      <EuiPanel hasBorder hasShadow={false} paddingSize="none">
        <RequestExample
          apiExample={api}
          getCodeExample={(language) => fillSnippet(code[language], elasticsearchUrl)}
          view={view}
          onViewChange={setView}
          testSubjPrefix={testSubjPrefix}
          telemetryPrefix={telemetryPrefix}
        />
        {footer && (
          <>
            <EuiHorizontalRule margin="none" />
            <EuiPanel paddingSize="s" hasShadow={false} color="transparent" hasBorder={false}>
              {footer}
            </EuiPanel>
          </>
        )}
      </EuiPanel>
    </>
  );
};
