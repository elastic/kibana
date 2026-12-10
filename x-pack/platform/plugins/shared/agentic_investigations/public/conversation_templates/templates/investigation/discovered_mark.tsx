/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiIcon } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

/** The tooltip line of a team or service record that is only discovered, not known or confirmed. */
export const DISCOVERED_TIP = i18n.translate('xpack.agenticInvestigations.discovered.tip', {
  defaultMessage: 'Discovered · not confirmed yet',
});

/**
 * A small dotted circle before a badge's name: the record behind it is only discovered. Quiet on
 * purpose: known and confirmed records carry no mark. It is not the "?" that says the team may not
 * own the service, and the two can show together.
 */
export const DiscoveredMark: React.FC = () => (
  <EuiIcon
    type="dashedCircle"
    size="s"
    color="subdued"
    aria-hidden="true"
    css={{ marginInlineEnd: 4, verticalAlign: 'text-bottom' }}
    data-test-subj="investigationDiscoveredMark"
  />
);

/** A badge label, with the discovered mark in front when the record is only discovered. */
export const WithDiscoveredMark: React.FC<{
  isDiscovered: boolean;
  children: React.ReactNode;
}> = ({ isDiscovered, children }) => (
  <>
    {isDiscovered ? <DiscoveredMark /> : null}
    {children}
  </>
);

/** A tooltip's content, with the discovered line added when the record is only discovered. */
export const tipWithDiscovered = (content: React.ReactNode, isDiscovered: boolean) =>
  isDiscovered ? (
    <>
      {content}
      <br />
      <span data-test-subj="investigationDiscoveredTip">{DISCOVERED_TIP}</span>
    </>
  ) : (
    content
  );
