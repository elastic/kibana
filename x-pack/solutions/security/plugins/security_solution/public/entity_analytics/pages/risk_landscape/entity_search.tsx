/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  EuiButtonIcon,
  EuiIcon,
  EuiLink,
  EuiPopover,
  EuiPopoverFooter,
  EuiSelectable,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  type EuiSelectableOption,
} from '@elastic/eui';
import type { EntityType } from '../../../../common/entity_analytics/types';
import { EntityIconByType } from '../../components/entity_store/entity_icon_by_type';
import { RiskScoreCell } from '../../components/home/entities_table/risk_score_cell';
import type { SpotlightEntity } from './landscape_data';

/** The canvas search: any entity by name, riskiest first; "/" opens it. */
export const EntitySearch: React.FC<{
  entities: SpotlightEntity[];
  allEntitiesLink: { href: string; onClick: (event: React.MouseEvent) => void };
  onSelect: (entity: SpotlightEntity) => void;
}> = ({ entities, allEntitiesLink, onSelect }) => {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === '/' && !(event.target as HTMLElement).closest('input, textarea')) {
        event.preventDefault();
        setIsOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const options = useMemo<Array<EuiSelectableOption<{ entity: SpotlightEntity }>>>(
    () =>
      [...entities]
        .sort((a, b) => b.risk - a.risk)
        .map((entity) => ({
          key: entity.id,
          label: entity.name,
          entity,
          prepend: <EuiIcon type={EntityIconByType[entity.type as EntityType]} color="subdued" />,
          append: entity.level === 'Unknown' ? undefined : <RiskScoreCell riskScore={entity.risk} />,
        })),
    [entities]
  );

  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="downRight"
      panelPaddingSize="none"
      aria-label="Search entities"
      button={
        <EuiToolTip content="Search entities (/)" disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="search"
            size="m"
            color="text"
            aria-label="Search entities"
            onClick={() => setIsOpen((open) => !open)}
            data-test-subj="eaSpotlightSearch"
            css={{
              border: euiTheme.border.thin,
              borderRadius: euiTheme.border.radius.medium,
              background: euiTheme.colors.backgroundBasePlain,
            }}
          />
        </EuiToolTip>
      }
    >
      <EuiSelectable
        searchable
        singleSelection
        options={options}
        searchProps={{ placeholder: 'Search entities by name', autoFocus: true, compressed: true }}
        listProps={{ rowHeight: 36, showIcons: false }}
        onChange={(_, __, changed) => {
          setIsOpen(false);
          onSelect(changed.entity);
        }}
        css={{ width: 360 }}
        noMatchesMessage="No entities match"
      >
        {(list, search) => (
          <>
            <div css={{ padding: euiTheme.size.s }}>{search}</div>
            {list}
            <EuiPopoverFooter paddingSize="s">
              <EuiText size="xs">
                <EuiLink {...allEntitiesLink}>
                  <EuiIcon type="list" size="s" /> {`Show all ${entities.length} entities`}
                </EuiLink>
              </EuiText>
            </EuiPopoverFooter>
          </>
        )}
      </EuiSelectable>
    </EuiPopover>
  );
};
