/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiAccordion,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';

export interface RejectedItem {
  key: string;
  name: string;
}

/**
 * What a person rejected, at the foot of the Discovered tab. Collapsed: it is rarely needed, but
 * nothing is lost. Restore takes an item back (it is confirmed again).
 */
export const RejectedSection = ({
  items,
  canManage,
  onRestore,
  testSubject,
}: {
  items: RejectedItem[];
  canManage: boolean;
  onRestore: (item: RejectedItem) => void;
  testSubject: string;
}) => {
  const id = useGeneratedHtmlId({ prefix: 'nightshiftRejected' });
  if (items.length === 0) {
    return null;
  }
  return (
    <>
      <EuiSpacer size="l" />
      <EuiAccordion
        id={id}
        initialIsOpen={false}
        buttonContent={i18n.translate('xpack.nightshift.rejectedSection.title', {
          defaultMessage: 'Rejected ({count})',
          values: { count: items.length },
        })}
        data-test-subj={`${testSubject}Rejected`}
      >
        <EuiSpacer size="s" />
        {items.map((item) => (
          <EuiFlexGroup
            key={item.key}
            gutterSize="s"
            alignItems="center"
            responsive={false}
            data-test-subj={`${testSubject}RejectedRow-${item.key}`}
          >
            <EuiFlexItem>
              <EuiText size="s">{item.name}</EuiText>
            </EuiFlexItem>
            {canManage ? (
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="xs"
                  iconType="refresh"
                  onClick={() => onRestore(item)}
                  data-test-subj={`${testSubject}Restore-${item.key}`}
                >
                  {i18n.translate('xpack.nightshift.rejectedSection.restore', {
                    defaultMessage: 'Restore',
                  })}
                </EuiButtonEmpty>
              </EuiFlexItem>
            ) : null}
          </EuiFlexGroup>
        ))}
      </EuiAccordion>
    </>
  );
};
