/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonIcon,
  EuiLink,
  EuiPopover,
  EuiSpacer,
  EuiPopoverTitle,
  EuiText,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useKibana } from '../../../common/lib/kibana';
import { VALUE_FORMAT_INFO_BUTTON_TEST_ID, VALUE_FORMAT_INFO_LINK_TEST_ID } from './test_ids';

const BUTTON_ARIA_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.valueFormatInfo.ariaLabel',
  {
    defaultMessage: 'About value formatting',
  }
);

const TITLE = i18n.translate('xpack.securitySolution.flyout.valueFormatInfo.title', {
  defaultMessage: 'Value formatting',
});

const DESCRIPTION = i18n.translate('xpack.securitySolution.flyout.valueFormatInfo.description', {
  defaultMessage:
    'Field formatters on the Security solution default data view control how values appear here.',
});

const LINK_LABEL = i18n.translate('xpack.securitySolution.flyout.valueFormatInfo.linkLabel', {
  defaultMessage: 'Edit field formatters',
});

const popoverBodyCss = css`
  max-width: 300px;
`;

export interface ValueFormatInfoProps {
  /**
   * Id of the data view holding the field formatters
   */
  dataViewId?: string;
}

/**
 * Info icon for the value column header, explaining where value formats come from.
 */
export const ValueFormatInfo = memo(({ dataViewId }: ValueFormatInfoProps) => {
  const {
    services: { application },
  } = useKibana();
  const titleId = useGeneratedHtmlId();
  const [isOpen, setIsOpen] = useState(false);
  const togglePopover = useCallback(() => setIsOpen((open) => !open), []);
  const closePopover = useCallback(() => setIsOpen(false), []);

  const canManageDataViews = Boolean(application?.capabilities.management?.kibana?.indexPatterns);
  const href =
    dataViewId && canManageDataViews
      ? application.getUrlForApp('management', {
          path: `/kibana/dataViews/dataView/${encodeURIComponent(dataViewId)}`,
        })
      : undefined;

  return (
    <EuiPopover
      button={
        <EuiToolTip content={BUTTON_ARIA_LABEL} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="info"
            size="xs"
            aria-label={BUTTON_ARIA_LABEL}
            onClick={togglePopover}
            data-test-subj={VALUE_FORMAT_INFO_BUTTON_TEST_ID}
          />
        </EuiToolTip>
      }
      isOpen={isOpen}
      closePopover={closePopover}
      anchorPosition="upCenter"
      aria-labelledby={titleId}
    >
      <EuiPopoverTitle id={titleId}>{TITLE}</EuiPopoverTitle>
      <EuiText size="s" css={popoverBodyCss}>
        <p>{DESCRIPTION}</p>
      </EuiText>
      {href && (
        <>
          <EuiSpacer size="xs" />
          <EuiLink href={href} target="_blank" data-test-subj={VALUE_FORMAT_INFO_LINK_TEST_ID}>
            {LINK_LABEL}
          </EuiLink>
        </>
      )}
    </EuiPopover>
  );
});

ValueFormatInfo.displayName = 'ValueFormatInfo';
