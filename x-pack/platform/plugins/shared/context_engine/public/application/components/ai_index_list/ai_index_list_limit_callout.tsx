/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import React from 'react';

/** Says what the list leaves out, so the client-side search is not read as a search of the space. */
export const AiIndexListLimitCallout = ({ shown, total }: { shown: number; total: number }) => (
  <>
    <KbnWarningCallout
      announceOnMount
      size="s"
      data-test-subj="contextAiIndexListLimitCallout"
      title={i18n.translate('xpack.contextEngine.landing.limit.title', {
        defaultMessage: 'Showing {shown} of {total} AI Indexes',
        values: { shown, total },
      })}
      text={i18n.translate('xpack.contextEngine.landing.limit.description', {
        defaultMessage: 'Search and filters match the {shown} shown here.',
        values: { shown },
      })}
    />
    <EuiSpacer size="m" />
  </>
);
