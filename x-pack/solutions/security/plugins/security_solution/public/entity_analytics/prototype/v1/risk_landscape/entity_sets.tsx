/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiButtonEmpty, EuiContextMenuItem, EuiContextMenuPanel, EuiPopover } from '@elastic/eui';
import type { SpotlightEntitySet } from '../../../pages/risk_landscape/spotlight_canvas';

/** "Risk movers (4)"; a set with no count says so in place of the number. */
const getLabel = ({ label, entities, isLoading }: SpotlightEntitySet) =>
  `${label} (${isLoading ? '…' : entities ? entities.length : 'N/A'})`;

/**
 * Which entities the selector steps through: the riskiest ones or those behind one of the Needs
 * attention signals, each with how many they are.
 */
export const EntitySetSelect: React.FC<{
  sets: SpotlightEntitySet[];
  activeSetId?: string;
  onSelect: (id: string) => void;
}> = ({ sets, activeSetId, onSelect }) => {
  const [isOpen, setIsOpen] = useState(false);
  const active = sets.find(({ id }) => id === activeSetId) ?? sets[0];
  return (
    <EuiPopover
      aria-label="Entities to step through"
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="upLeft"
      panelPaddingSize="none"
      button={
        <EuiButtonEmpty
          size="s"
          color="text"
          iconType="chevronSingleDown"
          iconSide="right"
          onClick={() => setIsOpen((prev) => !prev)}
          data-test-subj="eaSpotlightEntitySet"
        >
          {getLabel(active)}
        </EuiButtonEmpty>
      }
    >
      <EuiContextMenuPanel
        size="s"
        items={sets.map((set) => (
          <EuiContextMenuItem
            key={set.id}
            icon={set.id === active.id ? 'check' : 'empty'}
            disabled={!set.entities?.length}
            toolTipContent={set.entities ? undefined : set.unavailable}
            toolTipProps={{ position: 'right' }}
            onClick={() => {
              setIsOpen(false);
              onSelect(set.id);
            }}
            data-test-subj={`eaSpotlightEntitySet-${set.id}`}
          >
            {getLabel(set)}
          </EuiContextMenuItem>
        ))}
      />
    </EuiPopover>
  );
};
