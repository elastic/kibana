/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef } from 'react';
import { EuiPageSection, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useAbortableAsync } from '@kbn/react-hooks';
import { KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { useApiClient } from '../../hooks/use_api_client';
import { useIndices } from '../../hooks/use_indices';

/**
 * Says which of the remote clusters the views search can't be used: the ones that are down, whose
 * data is missing from every view, and the ones without session summaries, whose sessions are
 * missing from the sessions and the Overview figures built from them. It shows nothing when only
 * this cluster is searched, when all the remote clusters are fine, or when their status can't be
 * read: it never gets in the way of the page. `inPageSection` pads it as a page section, for a
 * page whose sections are padded each.
 */
export function RemoteClustersCallout({ inPageSection = false }: { inPageSection?: boolean }) {
  const apiClient = useApiClient();
  const {
    indices: { remoteClusters },
  } = useIndices();
  // Read again when the settings change, which changes the clusters the indices name.
  const clustersKey = remoteClusters.join(',');
  const { value, refresh } = useAbortableAsync(
    ({ signal }) =>
      apiClient.fetch('GET /internal/digital_experience/settings/clusters', { signal }),
    [apiClient]
  );
  const isFirstRead = useRef(true);
  useEffect(() => {
    if (isFirstRead.current) {
      isFirstRead.current = false;
      return;
    }
    refresh();
  }, [clustersKey, refresh]);

  const clusters = value?.clusters ?? [];
  const down = clusters.filter(({ isConnected }) => !isConnected).map(({ name }) => name);
  const withoutSummaries = clusters
    .filter(({ isConnected, hasSessionSummaries }) => isConnected && !hasSessionSummaries)
    .map(({ name }) => name);
  if (down.length === 0 && withoutSummaries.length === 0) {
    return null;
  }

  const callouts = (
    <>
      {down.length > 0 && (
        <KbnWarningCallout
          data-test-subj="digitalExperienceRemoteClustersDown"
          size="s"
          title={i18n.translate('xpack.digitalExperience.remoteClusters.callout.downTitle', {
            defaultMessage: 'Showing partial results',
          })}
          text={i18n.translate('xpack.digitalExperience.remoteClusters.callout.downText', {
            defaultMessage:
              '{count, plural, one {The remote cluster {clusters} is} other {The remote clusters {clusters} are}} not connected, so {count, plural, one {its} other {their}} data is missing.',
            values: { count: down.length, clusters: down.join(', ') },
          })}
        />
      )}
      {down.length > 0 && withoutSummaries.length > 0 && <EuiSpacer size="s" />}
      {withoutSummaries.length > 0 && (
        <KbnInfoCallout
          data-test-subj="digitalExperienceRemoteClustersNoSummaries"
          size="s"
          title={i18n.translate('xpack.digitalExperience.remoteClusters.callout.noSummariesTitle', {
            defaultMessage: 'No session summaries on some remote clusters',
          })}
          text={i18n.translate('xpack.digitalExperience.remoteClusters.callout.noSummariesText', {
            defaultMessage:
              'Sessions from {clusters} are missing from the Sessions list. Turn sessions on in the Kibana of {count, plural, one {that cluster} other {those clusters}}.',
            values: { count: withoutSummaries.length, clusters: withoutSummaries.join(', ') },
          })}
        />
      )}
      {!inPageSection && <EuiSpacer size="m" />}
    </>
  );
  return inPageSection ? (
    <EuiPageSection paddingSize="m" restrictWidth={false}>
      {callouts}
    </EuiPageSection>
  ) : (
    callouts
  );
}
