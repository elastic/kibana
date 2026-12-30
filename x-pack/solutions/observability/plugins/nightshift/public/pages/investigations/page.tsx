/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiPageTemplate } from '@elastic/eui';
import React from 'react';
import { NightshiftAppHeader, type NightshiftAppHeaderProps } from '../../components/app_header';
import { usePageSectionPaddingSize } from '../../hooks/use_is_mobile';

export function InvestigationsPage({
  headerProps,
}: {
  headerProps: Pick<
    NightshiftAppHeaderProps,
    'onStartInvestigationClick' | 'onSettingsClick' | 'settingsHref'
  >;
}): React.ReactElement {
  const sectionPaddingSize = usePageSectionPaddingSize();

  return (
    <>
      <NightshiftAppHeader {...headerProps} page="investigations" />
      <EuiPageTemplate.Section
        component="div"
        color="transparent"
        paddingSize={sectionPaddingSize}
        restrictWidth={false}
        css={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}
        data-test-subj="nightshiftInvestigationsPage"
      />
    </>
  );
}
