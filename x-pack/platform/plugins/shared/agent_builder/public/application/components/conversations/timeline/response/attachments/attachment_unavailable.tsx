/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCallOut } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

const title = i18n.translate('xpack.agentBuilder.attachments.unavailable.title', {
  defaultMessage: 'This attachment is unavailable',
});

/** Shown in place of an attachment card when its id resolves to nothing once loading has settled. */
export const AttachmentUnavailable: React.FC = () => (
  <EuiCallOut
    title={title}
    color="warning"
    iconType="warning"
    size="s"
    data-test-subj="agentBuilderAttachmentUnavailable"
  />
);
