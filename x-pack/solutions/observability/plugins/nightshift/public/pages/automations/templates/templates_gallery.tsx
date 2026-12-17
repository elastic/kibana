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
import { useAutomationConnections } from '../connections/use_automation_connections';
import type { AutomationTemplate } from './automation_templates';
import { TemplateCard } from './template_card';
import { useAddTemplateAutomation } from './use_add_template_automation';

interface TemplatesGalleryProps {
  templates: readonly AutomationTemplate[];
  /** Opens the form prefilled from the template, where missing tools can be connected. */
  onUseTemplate: (template: AutomationTemplate) => void;
  onHighlight?: (template: AutomationTemplate | undefined) => void;
  columns: number;
  /** Shows the templates but blocks using them, with this reason in a tooltip. */
  disabledReason?: string;
}

export const TemplatesGallery = ({
  templates,
  onUseTemplate,
  onHighlight,
  columns,
  disabledReason,
}: TemplatesGalleryProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const isMobile = useIsMobile();
  const { add, isAdded, addingId } = useAddTemplateAutomation();
  const { isReady } = useAutomationConnections();

  return (
    <div
      data-test-subj="nightshiftAutomationTemplatesGallery"
      css={css`
        display: grid;
        grid-template-columns: repeat(${isMobile ? 1 : columns}, minmax(0, 1fr));
        gap: ${euiTheme.size.m};
      `}
    >
      {templates.map((template) => (
        <TemplateCard
          key={template.id}
          template={template}
          onAdd={(selected) => {
            if (!isReady(selected.requirements) || !add(selected)) onUseTemplate(selected);
          }}
          onCustomize={onUseTemplate}
          onHighlight={onHighlight}
          isAdded={isAdded(template)}
          isAdding={addingId === template.id}
          disabledReason={disabledReason}
        />
      ))}
    </div>
  );
};
