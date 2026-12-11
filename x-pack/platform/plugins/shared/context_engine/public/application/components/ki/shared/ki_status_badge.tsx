/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBadge } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import type { KiStatus } from '../../../../../common/ki_lifecycle_status';
import { kiLabelCapitalizeCss } from './ki_type_display';

/** Only Failed stands out; other statuses use the default badge. */
const KI_STATUS_BADGE_COLOR: Record<KiStatus, 'default' | 'success' | 'danger'> = {
  active: 'success',
  deleted: 'default',
  verification_failed: 'danger',
  expired: 'default',
};

const KI_STATUS_LABEL: Record<KiStatus, string> = {
  active: i18n.translate('xpack.contextEngine.kiStatus.active', { defaultMessage: 'active' }),
  deleted: i18n.translate('xpack.contextEngine.kiStatus.deleted', { defaultMessage: 'deleted' }),
  verification_failed: i18n.translate('xpack.contextEngine.kiStatus.verificationFailed', {
    defaultMessage: 'failed',
  }),
  expired: i18n.translate('xpack.contextEngine.kiStatus.expired', { defaultMessage: 'expired' }),
};

const KI_VERIFICATION_FAILED_TITLE = i18n.translate(
  'xpack.contextEngine.kiStatus.verificationFailedTitle',
  { defaultMessage: 'Verification failed' }
);

interface KiStatusBadgeProps {
  status: KiStatus;
  'data-test-subj'?: string;
}

export const KiStatusBadge = ({
  status,
  'data-test-subj': dataTestSubj = 'contextKiRowLifecycleStatus',
}: KiStatusBadgeProps) => (
  <EuiBadge
    color={KI_STATUS_BADGE_COLOR[status]}
    data-test-subj={dataTestSubj}
    css={kiLabelCapitalizeCss}
    title={status === 'verification_failed' ? KI_VERIFICATION_FAILED_TITLE : undefined}
  >
    {KI_STATUS_LABEL[status]}
  </EuiBadge>
);
