/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import type { IconType } from '@elastic/eui';
import { EuiAvatar, EuiIcon, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import type { NotificationListItem } from '../../common';
import { getNamespacePresentation } from '../namespace_presentation';

const ML_ICON = 'machineLearningApp';
const ELASTIC_LOGO = 'logoElastic';

const elasticName = i18n.translate('xpack.notificationCenter.avatar.elasticName', {
  defaultMessage: 'Elastic',
});

export interface NotificationAvatarProps {
  notification: NotificationListItem;
}

const useStyles = () => {
  const { euiTheme } = useEuiTheme();

  return useMemo(
    () => ({
      wrap: css`
        position: relative;
        display: inline-flex;
        flex-shrink: 0;
      `,
      namespaceIcon: css`
        position: absolute;
        right: -${euiTheme.size.xs};
        bottom: -${euiTheme.size.xxs};
        display: inline-flex;
        padding: 1px;
        border-radius: 50%;
        background: ${euiTheme.colors.emptyShade};
      `,
    }),
    [euiTheme]
  );
};

const NamespaceBadge = ({ prettyName, icon }: { prettyName: string; icon: IconType }) => {
  const styles = useStyles();

  return (
    <span
      css={styles.namespaceIcon}
      role="img"
      aria-label={prettyName}
      data-test-subj="notificationCenterNamespaceIcon"
    >
      <EuiIcon type={icon} size="s" aria-hidden={true} />
    </span>
  );
};

/** Sender initials with the namespace icon, or the namespace icon alone. ML uses the Elastic logo with the ML icon overlapping. */
export const NotificationAvatar = ({ notification }: NotificationAvatarProps) => {
  const styles = useStyles();
  const { prettyName, icon } = getNamespacePresentation(notification.namespace);
  const senderLabel = notification.sender?.name ?? notification.sender?.id;

  if (icon === ML_ICON) {
    return (
      <span css={styles.wrap} data-test-subj="notificationCenterAvatar">
        <EuiAvatar
          name={elasticName}
          iconType={ELASTIC_LOGO}
          iconColor={null}
          size="m"
          color="plain"
          data-test-subj="notificationCenterElasticAvatar"
        />
        <NamespaceBadge prettyName={prettyName} icon={icon} />
      </span>
    );
  }

  if (!senderLabel) {
    return (
      <span css={styles.wrap} data-test-subj="notificationCenterAvatar">
        <EuiAvatar
          name={prettyName}
          iconType={icon}
          size="m"
          color="subdued"
          data-test-subj="notificationCenterNamespaceAvatar"
        />
      </span>
    );
  }

  return (
    <span css={styles.wrap} data-test-subj="notificationCenterAvatar">
      <EuiAvatar name={senderLabel} size="m" data-test-subj="notificationCenterSenderAvatar" />
      <NamespaceBadge prettyName={prettyName} icon={icon} />
    </span>
  );
};
