/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiText, EuiLink } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EBT_CLICK_ACTIONS, getEbtProps } from '@kbn/ebt-click';
import { DIGITAL_EXPERIENCE_EBT_ELEMENTS } from '../ebt_constants';
import { EDOT_BROWSER_DOCS_URL } from '../utils/doc_links';
import { NO_BACKEND_REASONS } from '../utils/trace_messages';

export function TraceHelp({ showReasons = false }: { showReasons?: boolean }) {
  return (
    <EuiText size="s" color="subdued">
      {showReasons && <p>{NO_BACKEND_REASONS}</p>}
      <p>
        {i18n.translate('xpack.digitalExperience.trace.checkPropagation', {
          defaultMessage:
            'Check that the API receives traceparent. For trusted cross-origin APIs, allow the header in the CORS configuration.',
        })}{' '}
        <EuiLink
          external
          target="_blank"
          href={EDOT_BROWSER_DOCS_URL}
          data-test-subj="digitalExperienceTraceHelp"
          {...getEbtProps({
            action: EBT_CLICK_ACTIONS.ADD_DATA,
            element: DIGITAL_EXPERIENCE_EBT_ELEMENTS.INSTRUMENTATION_DOCS_LINK,
          })}
        >
          {i18n.translate('xpack.digitalExperience.trace.docs', {
            defaultMessage: 'EDOT Browser setup',
          })}
        </EuiLink>
      </p>
    </EuiText>
  );
}
