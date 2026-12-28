/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { EuiFieldTextProps } from '@elastic/eui';
import { EuiButton, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { z } from '@kbn/zod/v4';
import type { BaseWidgetProps } from '../types';
import { TextWidget } from './text_widget';

type LaunchLinkTextWidgetProps = BaseWidgetProps<z.ZodString, EuiFieldTextProps>;

const DEFAULT_LAUNCH_LABEL = i18n.translate(
  'responseOpsFormGenerator.launchLinkText.defaultLabel',
  {
    defaultMessage: 'Open setup page',
  }
);

/**
 * A text field whose value is produced elsewhere (for example a role ARN created by a
 * CloudFormation stack): shows a button that opens the setup page from `launchUrl` metadata
 * in a new tab. Without `launchUrl` it is a plain text field.
 */
export const LaunchLinkTextWidget: React.FC<LaunchLinkTextWidgetProps> = (props) => {
  const { path, schema, meta, formConfig } = props;
  const { launchUrl, launchLabel } = meta.getMeta(schema);
  const testSubj = `generator-launch-link-${path.replace(/\./g, '-')}`;

  return (
    <>
      {typeof launchUrl === 'string' && launchUrl.length > 0 && (
        <>
          <EuiButton
            size="s"
            iconType="external"
            iconSide="right"
            href={launchUrl}
            target="_blank"
            rel="noopener noreferrer"
            isDisabled={formConfig.disabled}
            data-test-subj={testSubj}
          >
            {typeof launchLabel === 'string' && launchLabel.length > 0
              ? launchLabel
              : DEFAULT_LAUNCH_LABEL}
          </EuiButton>
          <EuiSpacer size="s" />
        </>
      )}
      <TextWidget {...props} />
    </>
  );
};
