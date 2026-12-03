/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useState } from 'react';
import {
  EuiPopover,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { ContextSwitcherTriggerButton } from './context_switcher_trigger_button';
import { ContextSwitcherPopoverContent } from './context_switcher_popover_content';
import { type ContextSwitcherProps } from './types';
import { ContextSwitcherStoreProvider } from './state';
import { POPOVER_WIDTH_PX } from './constants';

const CONTEXT_SWITCHER_ARIA_LABEL = i18n.translate('contextSwitcherComponents.popover.ariaLabel', {
  defaultMessage: 'Context switcher',
});

/**
 * The context switcher component.
 * It shows a trigger button and a popover.
 * The popover can be a single step or a two step content.
 * The single step content is the spaces list.
 * The two step content is the context menu and the spaces list.
 */
export const ContextSwitcher = ({
  spaces,
  environmentContext,
  footerLinks,
  onOpen,
  allowSpaceSolutionVisibility,
}: ContextSwitcherProps) => {
  const [isOpen, setIsOpen] = useState(false);

  const togglePopover = useCallback(() => {
    setIsOpen((prev) => {
      if (!prev) onOpen?.();
      return !prev;
    });
  }, [onOpen]);

  const closePopover = useCallback(() => setIsOpen(false), []);

  return (
    <ContextSwitcherStoreProvider 
      spaces={spaces.items} 
      activeSpaceId={spaces.active.id} 
      environmentContext={environmentContext}
      allowSpaceSolutionVisibility={allowSpaceSolutionVisibility}>
      <EuiPopover
        aria-label={CONTEXT_SWITCHER_ARIA_LABEL}
        button={
          <ContextSwitcherTriggerButton
            onClick={togglePopover}
            isSelected={isOpen}
          />
        }
        isOpen={isOpen}
        closePopover={closePopover}
        anchorPosition="downLeft"
        panelStyle={{ width: POPOVER_WIDTH_PX }}
        panelPaddingSize="s"
        panelProps={{ 'data-test-subj': 'contextSwitcherPopoverPanel' }}
        ownFocus
        repositionOnScroll
        data-test-subj="contextSwitcherPopover"
      >
       <ContextSwitcherPopoverContent 
          closePopover={closePopover}
          footerLinks={footerLinks} 
          spacesConfig={spaces}
        />
      </EuiPopover>
    </ContextSwitcherStoreProvider>
  );
};
