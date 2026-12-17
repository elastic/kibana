/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { useEuiTheme } from '@elastic/eui';
import { useIsMobile } from '../../../hooks/use_is_mobile';
import type { AutomationTemplate } from './automation_templates';
import { TemplateCard } from './template_card';

interface TemplatesGalleryProps {
  templates: readonly AutomationTemplate[];
  onUseTemplate: (template: AutomationTemplate) => void;
  onHighlight?: (template: AutomationTemplate | undefined) => void;
  /** Shows the templates but blocks using them, with this reason in a tooltip. */
  disabledReason?: string;
}

export const TemplatesGallery = ({
  templates,
  onUseTemplate,
  onHighlight,
  disabledReason,
}: TemplatesGalleryProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const isMobile = useIsMobile();

  return (
    <div
      data-test-subj="nightshiftAutomationTemplatesGallery"
      css={css`
        display: grid;
        grid-template-columns: repeat(${isMobile ? 1 : 2}, minmax(0, 1fr));
        gap: ${euiTheme.size.m};
      `}
    >
      {templates.map((template) => (
        <TemplateCard
          key={template.id}
          template={template}
          onUse={onUseTemplate}
          onHighlight={onHighlight}
          disabledReason={disabledReason}
        />
      ))}
    </div>
  );
};
