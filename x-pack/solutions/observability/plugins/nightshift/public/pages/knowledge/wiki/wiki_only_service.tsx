/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiLoadingSpinner } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useEffect, useRef, useState } from 'react';
import { ObjectFlyoutLayout } from '../../ownership/object_flyout';
import { useOwnershipApiActions } from '../../../data/ownership/use_ownership_api';
import { ServiceFlyout } from '../../ownership/service_flyout';

/**
 * A service the wiki only wrote about opens in the same flyout as any other service. It has no
 * record yet, so one is made as suggested on opening (the same call that opens a service seen only
 * in the data), and then the service's flyout shows it with its tick to confirm.
 */
export const WikiOnlyServiceFlyout = ({ id, onClose }: { id: string; onClose: () => void }) => {
  const { recordSeenService } = useOwnershipApiActions();
  const [ready, setReady] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    recordSeenService
      .mutateAsync({
        name: id,
        source: 'Nightshift wiki',
        evidence: i18n.translate('xpack.nightshift.knowledge.wikiOnly.evidence', {
          defaultMessage: 'The wiki has an entry about this service.',
        }),
      })
      .catch(() => undefined)
      .finally(() => setReady(true));
    // Once per opened service.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return ready ? (
    <ServiceFlyout id={id} onClose={onClose} />
  ) : (
    // The flyout around it is already open: this fills it while the record is made.
    <ObjectFlyoutLayout
      onClose={onClose}
      testSubject="nightshiftServiceFlyout"
      typeLabel="Service"
      name={id}
    >
      <EuiLoadingSpinner size="l" data-test-subj="nightshiftWikiOnlyServiceLoading" />
    </ObjectFlyoutLayout>
  );
};
