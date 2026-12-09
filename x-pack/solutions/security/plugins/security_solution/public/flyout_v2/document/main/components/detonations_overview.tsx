/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { memo, useCallback, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiHorizontalRule,
  EuiLink,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { DataTableRecord } from '@kbn/discover-utils';
import { ExpandablePanel } from '../../../shared/components/expandable_panel';
import { useFlyoutApi } from '../../../use_flyout_api';
import { useKibana } from '../../../../common/lib/kibana';
import { APP_UI_ID, SecurityPageName } from '../../../../../common/constants';
import { getAlertFiles } from '../../../detonation/alert_files';
import type { AlertFile } from '../../../detonation/alert_files';
import { addPendingDetonation } from '../../../detonation/pending_detonations';

export const INSIGHTS_DETONATIONS_TEST_ID = 'securitySolutionFlyoutInsightsDetonations';

const VERDICT_COLOR = { Malicious: 'danger', Suspicious: 'warning', Benign: 'success' } as const;

const TITLE = i18n.translate('xpack.securitySolution.flyout.document.insights.detonations.title', {
  defaultMessage: 'Detonations',
});
const TOOLTIP = i18n.translate(
  'xpack.securitySolution.flyout.document.insights.detonations.tooltip',
  { defaultMessage: 'Show all detonations' }
);
const DETONATED = i18n.translate(
  'xpack.securitySolution.flyout.document.insights.detonations.detonated',
  { defaultMessage: 'Detonated' }
);
const NOT_DETONATED = i18n.translate(
  'xpack.securitySolution.flyout.document.insights.detonations.notDetonated',
  { defaultMessage: 'Not detonated yet' }
);
const DETONATE = i18n.translate(
  'xpack.securitySolution.flyout.document.insights.detonations.detonate',
  { defaultMessage: 'Detonate' }
);
const DETONATING = i18n.translate(
  'xpack.securitySolution.flyout.document.insights.detonations.detonating',
  { defaultMessage: 'Detonating…' }
);
const VIEW_REPORT = i18n.translate(
  'xpack.securitySolution.flyout.document.insights.detonations.viewReport',
  { defaultMessage: 'View report' }
);
const VIEW_PROGRESS = i18n.translate(
  'xpack.securitySolution.flyout.document.insights.detonations.viewProgress',
  { defaultMessage: 'View progress' }
);
const RUNNING = i18n.translate(
  'xpack.securitySolution.flyout.document.insights.detonations.running',
  { defaultMessage: 'Running in the sandbox' }
);

const SectionLabel = ({ children }: { children: string }) => (
  <EuiText size="xs" color="subdued">
    <strong>{children}</strong>
  </EuiText>
);

export interface DetonationsOverviewProps {
  hit: DataTableRecord;
}

/**
 * Insights card with the detonation status of the files of the alert: the ones already detonated
 * with their verdict and key finding, and the ones that were not, each with a Detonate link.
 */
export const DetonationsOverview: FC<DetonationsOverviewProps> = memo(({ hit }) => {
  const { openDetonationFlyoutAsChild } = useFlyoutApi();
  const { application } = useKibana().services;
  const files = useMemo(() => getAlertFiles(hit), [hit]);
  // Files detonated from this card: they move to the detonated list while they run.
  const [startedIds, setStartedIds] = useState<string[]>([]);

  const detonated = files.filter((file) => file.detonation);
  const running = files.filter((file) => !file.detonation && startedIds.includes(file.id));
  const pending = files.filter((file) => !file.detonation && !startedIds.includes(file.id));

  const viewResults = useCallback(
    (file: AlertFile) =>
      openDetonationFlyoutAsChild({ skipDetonation: true, status: 'complete', fileName: file.fileName }),
    [openDetonationFlyoutAsChild]
  );

  const viewProgress = useCallback(
    (file: AlertFile) =>
      openDetonationFlyoutAsChild({
        skipDetonation: true,
        status: 'in_progress',
        fileName: file.fileName,
      }),
    [openDetonationFlyoutAsChild]
  );

  const detonate = useCallback(
    (file: AlertFile) => {
      addPendingDetonation(file);
      setStartedIds((current) => [...current, file.id]);
      openDetonationFlyoutAsChild({ fileName: file.fileName });
    },
    [openDetonationFlyoutAsChild]
  );

  const link = useMemo(
    () => ({
      callback: () => application.navigateToApp(APP_UI_ID, { deepLinkId: SecurityPageName.detonate }),
      tooltip: TOOLTIP,
    }),
    [application]
  );

  return (
    <ExpandablePanel header={{ title: TITLE, link }} data-test-subj={INSIGHTS_DETONATIONS_TEST_ID}>
      <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
        {(detonated.length > 0 || running.length > 0) && (
          <EuiFlexItem>
            <SectionLabel>{DETONATED}</SectionLabel>
            {detonated.map((file) => (
              <div key={file.id} css={{ padding: '6px 0' }} data-test-subj={`detonationsDetonated-${file.id}`}>
                <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                  <EuiFlexItem css={{ minWidth: 0 }}>
                    <EuiLink onClick={() => viewResults(file)} data-test-subj={`detonationsViewResults-${file.id}`}>
                      <strong>{file.fileName}</strong>
                    </EuiLink>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiBadge
                      color={VERDICT_COLOR[file.detonation!.verdict]}
                      onClick={() => viewResults(file)}
                      onClickAriaLabel={VIEW_REPORT}
                      data-test-subj={`detonationsVerdictBadge-${file.id}`}
                    >
                      {`${file.detonation!.verdict} · ${file.detonation!.score}`}
                    </EuiBadge>
                  </EuiFlexItem>
                </EuiFlexGroup>
                <EuiText size="xs" color="subdued">
                  {file.detonation!.keyFinding}
                </EuiText>
              </div>
            ))}
            {running.map((file) => (
              <div key={file.id} css={{ padding: '6px 0' }} data-test-subj={`detonationsRunning-${file.id}`}>
                <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                  <EuiFlexItem css={{ minWidth: 0 }}>
                    <EuiText size="s">
                      <strong>{file.fileName}</strong>
                    </EuiText>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiHealth color="primary">{DETONATING}</EuiHealth>
                  </EuiFlexItem>
                </EuiFlexGroup>
                <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                  <EuiFlexItem css={{ minWidth: 0 }}>
                    <EuiText size="xs" color="subdued">
                      {RUNNING}
                    </EuiText>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiLink
                      onClick={() => viewProgress(file)}
                      data-test-subj={`detonationsViewProgress-${file.id}`}
                    >
                      {VIEW_PROGRESS}
                    </EuiLink>
                  </EuiFlexItem>
                </EuiFlexGroup>
              </div>
            ))}
          </EuiFlexItem>
        )}
        {pending.length > 0 && (
          <>
            {(detonated.length > 0 || running.length > 0) && (
              <EuiHorizontalRule margin="xs" />
            )}
            <EuiFlexItem>
              <SectionLabel>{NOT_DETONATED}</SectionLabel>
              {pending.map((file) => (
                <div key={file.id} css={{ padding: '6px 0' }} data-test-subj={`detonationsPending-${file.id}`}>
                  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                    <EuiFlexItem css={{ minWidth: 0 }}>
                      <EuiText
                        size="s"
                        css={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                        title={file.fileName}
                      >
                        {file.fileName}
                      </EuiText>
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiLink onClick={() => detonate(file)} data-test-subj={`detonationsDetonate-${file.id}`}>
                        {DETONATE}
                      </EuiLink>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                  <EuiText
                    size="xs"
                    color="subdued"
                    css={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                    title={file.description}
                  >
                    {file.description}
                  </EuiText>
                </div>
              ))}
            </EuiFlexItem>
          </>
        )}
      </EuiFlexGroup>
    </ExpandablePanel>
  );
});

DetonationsOverview.displayName = 'DetonationsOverview';
