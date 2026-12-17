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
import type { NotificationSenderAvatar } from './types';

const ML_ICON = 'machineLearningApp';
const ELASTIC_LOGO = 'logoElastic';

export interface NotificationAvatarProps {
  namespaceLabel: string;
  namespaceIcon: IconType;
  senderLabel?: string;
  senderAvatar?: NotificationSenderAvatar;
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
        inset-inline-end: -${euiTheme.size.xs};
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

/** Sender image (or initials) with the namespace icon, or the namespace icon alone. Machine Learning uses the Elastic logo. */
export const NotificationAvatar = ({
  namespaceLabel,
  namespaceIcon,
  senderLabel,
  senderAvatar,
}: NotificationAvatarProps) => {
  const styles = useStyles();
  const elasticName = i18n.translate('xpack.notificationCenterComponents.avatar.elasticNameLabel', {
    defaultMessage: 'Elastic',
  });

  if (namespaceIcon === ML_ICON) {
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
        <NamespaceBadge prettyName={namespaceLabel} icon={namespaceIcon} />
      </span>
    );
  }

  if (!senderLabel) {
    return (
      <span css={styles.wrap} data-test-subj="notificationCenterAvatar">
        <EuiAvatar
          name={namespaceLabel}
          iconType={namespaceIcon}
          size="m"
          color="subdued"
          data-test-subj="notificationCenterNamespaceAvatar"
        />
      </span>
    );
  }

  // EuiAvatar accepts an image or initials, not both.
  const imageUrl = senderAvatar?.imageUrl;

  return (
    <span css={styles.wrap} data-test-subj="notificationCenterAvatar">
      {imageUrl ? (
        <EuiAvatar
          name={senderLabel}
          size="m"
          imageUrl={imageUrl}
          {...(senderAvatar?.color && { color: senderAvatar.color })}
          data-test-subj="notificationCenterSenderAvatar"
        />
      ) : (
        <EuiAvatar
          name={senderLabel}
          size="m"
          {...(senderAvatar?.initials && { initials: senderAvatar.initials })}
          {...(senderAvatar?.color && { color: senderAvatar.color })}
          data-test-subj="notificationCenterSenderAvatar"
        />
      )}
      <NamespaceBadge prettyName={namespaceLabel} icon={namespaceIcon} />
    </span>
  );
};
