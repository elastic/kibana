/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import type { ReactNode } from 'react';
import { EuiButton, EuiEmptyPrompt, EuiIcon, EuiLink } from '@elastic/eui';
import type { IconColor, IconType } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { getRouterLinkProps } from '@kbn/router-utils';
import type { PanelMessageAction, PanelMessageProps, PanelMessageSeverity } from './types';

const SEVERITY_ICONS: Readonly<
  Record<
    PanelMessageSeverity,
    { readonly type: IconType; readonly color: IconColor; readonly label: string }
  >
> = {
  error: {
    type: 'error',
    color: 'danger',
    label: i18n.translate('presentationPanelMessage.errorIconAriaLabel', {
      defaultMessage: 'Error',
    }),
  },
  warning: {
    type: 'warning',
    color: 'warning',
    label: i18n.translate('presentationPanelMessage.warningIconAriaLabel', {
      defaultMessage: 'Warning',
    }),
  },
  info: {
    type: 'info',
    color: 'primary',
    label: i18n.translate('presentationPanelMessage.infoIconAriaLabel', {
      defaultMessage: 'Information',
    }),
  },
};

const VIEW_DETAILS_LABEL = i18n.translate('presentationPanelMessage.viewDetailsLinkLabel', {
  defaultMessage: 'View details',
});

const getActionLinkProps = ({ href, onClick }: PanelMessageAction) =>
  href && onClick ? getRouterLinkProps({ href, onClick }) : { href, onClick };

const styles = {
  wrapper: css({
    display: 'flex',
    width: '100%',
    height: '100%',
    overflow: 'auto',
  }),
};

/** Shared message for dashboard panel states, such as errors, warnings and expected empty states. */
export const PanelMessage = ({
  severity,
  title,
  body,
  icon,
  primaryAction,
  secondaryActions = [],
  onViewDetails,
  'data-test-subj': dataTestSubj = 'panelMessage',
}: PanelMessageProps): JSX.Element => {
  const { type: iconType, color: iconColor, label: iconLabel } = SEVERITY_ICONS[severity];

  const links: readonly PanelMessageAction[] = onViewDetails
    ? [
        ...secondaryActions,
        {
          label: VIEW_DETAILS_LABEL,
          onClick: onViewDetails,
          'data-test-subj': `${dataTestSubj}-viewDetails`,
        },
      ]
    : secondaryActions;

  // Each link is appended through a translated message, so translators control the spacing and
  // punctuation around it.
  const bodyWithLinks = links.reduce<ReactNode>(
    (content, action) => (
      <FormattedMessage
        id="presentationPanelMessage.bodyWithLink"
        defaultMessage="{body} {link}."
        description="Appends a link as its own short sentence after the body of a panel message, for example 'The query has an error. View details.'"
        values={{
          body: content,
          link: (
            <EuiLink {...getActionLinkProps(action)} data-test-subj={action['data-test-subj']}>
              {action.label}
            </EuiLink>
          ),
        }}
      />
    ),
    body
  );

  return (
    <div css={styles.wrapper} data-test-subj={dataTestSubj} data-severity={severity}>
      <EuiEmptyPrompt
        color="plain"
        hasBorder={false}
        layout="vertical"
        paddingSize="s"
        titleSize="xxs"
        icon={
          icon ?? (
            <EuiIcon
              type={iconType}
              color={iconColor}
              size="l"
              aria-label={iconLabel}
              data-test-subj={`${dataTestSubj}-icon`}
            />
          )
        }
        title={<h2 data-test-subj={`${dataTestSubj}-title`}>{title}</h2>}
        body={<p data-test-subj={`${dataTestSubj}-body`}>{bodyWithLinks}</p>}
        actions={
          primaryAction ? (
            <EuiButton
              color="text"
              size="s"
              {...getActionLinkProps(primaryAction)}
              data-test-subj={primaryAction['data-test-subj'] ?? `${dataTestSubj}-primaryAction`}
            >
              {primaryAction.label}
            </EuiButton>
          ) : undefined
        }
      />
    </div>
  );
};
