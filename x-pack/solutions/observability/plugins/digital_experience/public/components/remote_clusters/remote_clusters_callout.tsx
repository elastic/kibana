/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiPageSection, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import type { RemoteClusterProblem } from '../../../common/indices';
import { useRemoteClustersStatus } from '../../hooks/use_remote_clusters_status';

/**
 * Says which of the remote clusters the views search can't be used: the ones that are down, whose
 * data is missing from every view, and the ones without session summaries, whose sessions are
 * missing from the sessions and the Overview figures built from them. It shows nothing when only
 * this cluster is searched, when all the remote clusters are fine, or when their status can't be
 * read: it never gets in the way of the page. `inPageSection` pads it as a page section, for a
 * page whose sections are padded each.
 */
export function RemoteClustersCallout({ inPageSection = false }: { inPageSection?: boolean }) {
  const clusters = useRemoteClustersStatus();
  const namesOf = (problem: RemoteClusterProblem) =>
    clusters.filter((cluster) => cluster.problem === problem).map(({ name }) => name);
  const down = namesOf('unreachable');
  const removed = namesOf('removed');
  const failed = namesOf('failed');
  const withoutSummaries = clusters
    .filter(({ isConnected, hasSessionSummaries }) => isConnected && hasSessionSummaries === false)
    .map(({ name }) => name);
  if (
    down.length === 0 &&
    removed.length === 0 &&
    failed.length === 0 &&
    withoutSummaries.length === 0
  ) {
    return null;
  }

  const callouts = [
    down.length > 0 && (
      <KbnWarningCallout
        key="Down"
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
    ),
    removed.length > 0 && (
      <KbnWarningCallout
        key="Removed"
        data-test-subj="digitalExperienceRemoteClustersRemoved"
        size="s"
        title={i18n.translate('xpack.digitalExperience.remoteClusters.callout.removedTitle', {
          defaultMessage: 'Selected remote clusters not found',
        })}
        text={i18n.translate('xpack.digitalExperience.remoteClusters.callout.removedText', {
          defaultMessage:
            '{count, plural, one {The remote cluster {clusters} is} other {The remote clusters {clusters} are}} selected in the remote cluster settings but {count, plural, one {is} other {are}} no longer set up on this cluster, so {count, plural, one {its} other {their}} data is missing. Update the selection in the settings.',
          values: { count: removed.length, clusters: removed.join(', ') },
        })}
      />
    ),
    failed.length > 0 && (
      <KbnWarningCallout
        key="Failed"
        data-test-subj="digitalExperienceRemoteClustersFailed"
        size="s"
        title={i18n.translate('xpack.digitalExperience.remoteClusters.callout.failedTitle', {
          defaultMessage: 'Some remote clusters could not be searched',
        })}
        text={i18n.translate('xpack.digitalExperience.remoteClusters.callout.failedText', {
          defaultMessage:
            '{count, plural, one {The remote cluster {clusters} is} other {The remote clusters {clusters} are}} connected but could not be searched, so {count, plural, one {its} other {their}} data is missing. Check that your role can read the indices there.',
          values: { count: failed.length, clusters: failed.join(', ') },
        })}
      />
    ),
    withoutSummaries.length > 0 && (
      <KbnInfoCallout
        key="NoSummaries"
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
    ),
  ].filter(Boolean);

  const content = (
    <>
      <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
        {callouts}
      </EuiFlexGroup>
      {!inPageSection && <EuiSpacer size="m" />}
    </>
  );
  return inPageSection ? (
    <EuiPageSection paddingSize="m" restrictWidth={false}>
      {content}
    </EuiPageSection>
  ) : (
    content
  );
}
