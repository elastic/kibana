/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef } from 'react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';

import { CardIcon } from '../../../../../../components/package_icon';
import { VariantRow } from '../home/components/variant_row';
import type { IntegrationCardItem } from '../home';
import type { AddIntegrationModalSelection } from '../../../../add_integration_modal/types';

import { toSelection } from './to_selection';

export interface CollectionVariantsProps {
  /** The collection card, with the members that match the catalogue's filters. */
  collection: IntegrationCardItem;
  onBack: () => void;
  onSelect: (selection: AddIntegrationModalSelection) => void;
}

/**
 * The variants of a collection, for the Add integration modal: what the browse page's collection
 * flyout lists, shown in the modal, as a flyout would open under it. Picking a variant reports it
 * to the host instead of navigating.
 */
export const CollectionVariants: React.FC<CollectionVariantsProps> = ({
  collection: { title, description, groupMembers = [] },
  onBack,
  onSelect,
}) => {
  const backButtonRef = useRef<HTMLButtonElement>(null);

  // The tile that opened the collection is gone: keep the focus in the modal.
  useEffect(() => {
    backButtonRef.current?.focus();
  }, []);

  return (
    <div data-test-subj="fleetCatalogueCollection">
      <EuiButtonEmpty
        buttonRef={backButtonRef}
        iconType="chevronSingleLeft"
        flush="left"
        size="s"
        onClick={onBack}
        data-test-subj="fleetCatalogueCollectionBack"
      >
        <FormattedMessage
          id="xpack.fleet.addIntegrationModal.catalogue.collectionBackLabel"
          defaultMessage="All integrations"
        />
      </EuiButtonEmpty>
      <EuiSpacer size="s" />
      <EuiTitle size="s">
        <h3>{title}</h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiText size="s" color="subdued">
        <p>{description}</p>
      </EuiText>
      <EuiSpacer size="m" />
      <EuiFlexGroup direction="column" gutterSize="s">
        {groupMembers.map((member) => (
          <EuiFlexItem key={member.id}>
            <VariantRow
              variant={{
                id: member.id,
                title: member.title,
                description: member.description,
                icon: (
                  <CardIcon
                    icons={member.icons}
                    packageName={member.name}
                    integrationName={member.integration}
                    version={member.version}
                    size="l"
                  />
                ),
                onClick: () => onSelect(toSelection(member)),
                'data-test-subj': `collectionVariantRow-${member.id}`,
              }}
            />
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    </div>
  );
};
