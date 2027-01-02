/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopover,
  EuiScreenReaderOnly,
  EuiToolTip,
} from '@elastic/eui';
import { getEmptyValue } from '@kbn/agentic-investigations-common';
import { TABLE } from './translations';

/** Bounds the list of the remaining entities, so a long name truncates instead of widening it. */
const MORE_ENTITIES_MAX_WIDTH = 280;

export interface ScopeCellProps {
  investigationId: string;
  /** The impacted entities' names. */
  entities: readonly string[];
  /** The entities the queue is filtered to. */
  selectedEntities: readonly string[];
  /** Adds the entity to the entity filter, or removes it when it is already there. */
  onToggleEntity: (entity: string) => void;
}

const EntityBadge: React.FC<{
  entity: string;
  isSelected: boolean;
  onToggle: (entity: string) => void;
  'data-test-subj': string;
}> = ({ entity, isSelected, onToggle, 'data-test-subj': dataTestSubj }) => {
  const label = isSelected ? TABLE.removeFilter(entity) : TABLE.filterByEntity(entity);

  return (
    <EuiToolTip
      content={label}
      disableScreenReaderOutput
      anchorProps={{ css: { display: 'flex', minWidth: 0 } }}
    >
      <EuiBadge
        color="hollow"
        onClick={() => onToggle(entity)}
        onClickAriaLabel={label}
        data-test-subj={dataTestSubj}
      >
        {entity}
      </EuiBadge>
    </EuiToolTip>
  );
};

/**
 * What a row's investigation is about: its first impacted entity, and a "+N" badge listing the
 * rest. Every entity is a button that filters the queue by it, or stops filtering by it.
 */
export const ScopeCell: React.FC<ScopeCellProps> = ({
  investigationId,
  entities,
  selectedEntities,
  onToggleEntity,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const close = useCallback(() => setIsOpen(false), []);
  const toggleFromPopover = useCallback(
    (entity: string) => {
      close();
      onToggleEntity(entity);
    },
    [close, onToggleEntity]
  );
  const dataTestSubj = `alertzeroInvestigationScope-${investigationId}`;
  const [first, ...rest] = entities;

  if (first === undefined) {
    return (
      <span data-test-subj={`${dataTestSubj}-empty`}>
        <span aria-hidden="true">{getEmptyValue()}</span>
        <EuiScreenReaderOnly>
          <span>{TABLE.noEntities}</span>
        </EuiScreenReaderOnly>
      </span>
    );
  }

  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
      <EuiFlexItem grow={false} css={{ minWidth: 0 }}>
        <EntityBadge
          entity={first}
          isSelected={selectedEntities.includes(first)}
          onToggle={onToggleEntity}
          data-test-subj={`${dataTestSubj}-0`}
        />
      </EuiFlexItem>
      {rest.length > 0 && (
        <EuiFlexItem grow={false}>
          <EuiPopover
            isOpen={isOpen}
            closePopover={close}
            panelPaddingSize="s"
            anchorPosition="downLeft"
            aria-label={TABLE.showMoreEntities(rest.length)}
            button={
              <EuiBadge
                color="hollow"
                onClick={() => setIsOpen((open) => !open)}
                onClickAriaLabel={TABLE.showMoreEntities(rest.length)}
                data-test-subj={`${dataTestSubj}-more`}
              >
                {TABLE.moreEntities(rest.length)}
              </EuiBadge>
            }
          >
            <EuiFlexGroup
              direction="column"
              gutterSize="xs"
              alignItems="flexStart"
              css={{ maxWidth: MORE_ENTITIES_MAX_WIDTH }}
              data-test-subj={`${dataTestSubj}-moreList`}
            >
              {rest.map((entity, index) => (
                <EuiFlexItem key={entity} grow={false} css={{ minWidth: 0, maxWidth: '100%' }}>
                  <EntityBadge
                    entity={entity}
                    isSelected={selectedEntities.includes(entity)}
                    onToggle={toggleFromPopover}
                    data-test-subj={`${dataTestSubj}-${index + 1}`}
                  />
                </EuiFlexItem>
              ))}
            </EuiFlexGroup>
          </EuiPopover>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};
