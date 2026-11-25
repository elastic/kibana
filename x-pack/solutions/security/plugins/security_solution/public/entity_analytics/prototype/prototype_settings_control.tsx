/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiButtonIcon,
  EuiContextMenu,
  EuiPopover,
  type EuiContextMenuPanelDescriptor,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { PROTOTYPE_VERSION_OPTIONS, useActivePrototypeVersion } from './active_version';

const ARIA_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.prototypeSettings.ariaLabel',
  { defaultMessage: 'Prototype settings' }
);

const PROTOTYPE_VERSION_ITEM = i18n.translate(
  'xpack.securitySolution.entityAnalytics.prototypeSettings.prototypeVersion',
  { defaultMessage: 'Prototype version' }
);

const ROOT_PANEL_ID = 0;
const PROTOTYPE_PANEL_ID = 1;

/** Palette button in the chrome header; its menu switches the Entity analytics prototype version. */
export const PrototypeSettingsControl: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [version, setVersion] = useActivePrototypeVersion();

  const panels = useMemo<EuiContextMenuPanelDescriptor[]>(
    () => [
      {
        id: ROOT_PANEL_ID,
        title: ARIA_LABEL,
        items: [
          {
            name: PROTOTYPE_VERSION_ITEM,
            panel: PROTOTYPE_PANEL_ID,
            'data-test-subj': 'eaPrototypeSettingsPrototypeVersion',
          },
        ],
      },
      {
        id: PROTOTYPE_PANEL_ID,
        title: PROTOTYPE_VERSION_ITEM,
        items: PROTOTYPE_VERSION_OPTIONS.map((option) => ({
          name: option.label,
          icon: option.key === version ? 'check' : 'empty',
          onClick: () => {
            setVersion(option.key);
            setIsOpen(false);
          },
          'data-test-subj': `eaPrototypeSettingsPrototypeOption-${option.key}`,
        })),
      },
    ],
    [version, setVersion]
  );

  return (
    <EuiPopover
      button={
        <EuiButtonIcon
          iconType="palette"
          display="base"
          color="accent"
          size="s"
          aria-expanded={isOpen}
          aria-haspopup="true"
          aria-label={ARIA_LABEL}
          onClick={() => setIsOpen((open) => !open)}
          data-test-subj="eaPrototypeSettingsButton"
        />
      }
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      anchorPosition="downRight"
      repositionOnScroll
    >
      <EuiContextMenu
        initialPanelId={ROOT_PANEL_ID}
        panels={panels}
        size="s"
        data-test-subj="eaPrototypeSettingsMenu"
      />
    </EuiPopover>
  );
};
