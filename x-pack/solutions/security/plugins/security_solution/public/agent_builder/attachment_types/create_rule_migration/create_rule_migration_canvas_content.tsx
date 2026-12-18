/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiLoadingSpinner, EuiSpacer } from '@elastic/eui';
import {
  KbnDangerCallout,
  KbnInfoCallout,
  KbnSuccessCallout,
  KbnWarningCallout,
} from '@kbn/ui-callout';
import {
  ActionButtonType,
  type CanvasRenderCallbacks,
} from '@kbn/agent-builder-browser/attachments';
import { SecurityPageName } from '@kbn/security-solution-navigation';
import { SiemMigrationTaskStatus } from '../../../../common/siem_migrations/constants';
import { useKibana } from '../../../common/lib/kibana/kibana_react';
import { SecuritySolutionLinkButton } from '../../../common/components/links';
import { getRuleMigrationStats } from '../../../siem_migrations/rules/api';
import type { RuleMigrationStats } from '../../../siem_migrations/rules/types';
import {
  RuleMigrationDataInputBody,
  useRuleMigrationDataInput,
} from '../../../siem_migrations/rules/components/data_input_flyout';
import { MissingPrivilegesCallOut } from '../../../siem_migrations/rules/pages/missing_privileges_callout';
import * as i18n from './translations';

type WizardCallbacks = Pick<
  CanvasRenderCallbacks,
  'registerActionButtons' | 'updateOrigin' | 'closeCanvas' | 'sendMessage'
>;

/** Statuses the Manage page resumes in its upload flyout (`migration_ready_panel.tsx`). */
const RESUMABLE_STATUSES: ReadonlySet<SiemMigrationTaskStatus> = new Set([
  SiemMigrationTaskStatus.READY,
  SiemMigrationTaskStatus.STOPPED,
  SiemMigrationTaskStatus.INTERRUPTED,
]);

/**
 * Late async completions (uploads and starts poll for up to 90s) must not close a canvas the user
 * has since closed or replaced. Linking is always sent: it targets this card's attachment, and a
 * skipped link would leave the card unlinked and invite a duplicate migration.
 */
const useMountedCallbacks = ({ updateOrigin, closeCanvas, sendMessage }: WizardCallbacks) => {
  const isMounted = useRef(true);
  useEffect(
    () => () => {
      isMounted.current = false;
    },
    []
  );
  const { notifications } = useKibana().services;

  const linkMigration = useCallback(
    (migrationId: string) => {
      updateOrigin(migrationId)
        .then((result) => {
          // The link is saved; a warning means the server could not hand the migration over to
          // the agent (`onOriginUpdated`), so the user should name it in the chat.
          result?.warnings?.forEach((warning) => notifications.toasts.addWarning(warning));
        })
        .catch((error: Error) => {
          notifications.toasts.addError(error, { title: i18n.LINK_MIGRATION_ERROR });
        });
    },
    [updateOrigin, notifications.toasts]
  );
  /**
   * Hands the conversation back to the agent once translation started, so it reports the
   * migration's status. Skipped when the user already closed the canvas: they moved on.
   */
  const continueInChatIfMounted = useCallback(
    (migrationName: string) => {
      if (isMounted.current) {
        closeCanvas();
        sendMessage?.(i18n.getTranslationStartedMessage(migrationName));
      }
    },
    [closeCanvas, sendMessage]
  );

  return { linkMigration, continueInChatIfMounted };
};

interface CreateRuleMigrationWizardProps {
  initialMigrationStats?: RuleMigrationStats;
  callbacks: WizardCallbacks;
}

const CreateRuleMigrationWizard = React.memo<CreateRuleMigrationWizardProps>(
  ({ initialMigrationStats, callbacks }) => {
    const { registerActionButtons } = callbacks;
    const { siemMigrations } = useKibana().services;
    const { linkMigration, continueInChatIfMounted } = useMountedCallbacks(callbacks);
    // `onStartCompleted` takes no arguments; it reads the name of the latest migration stats.
    const migrationNameRef = useRef(initialMigrationStats?.name ?? '');
    const onStartCompleted = useCallback(
      () => continueInChatIfMounted(migrationNameRef.current),
      [continueInChatIfMounted]
    );

    useEffect(() => {
      if (!initialMigrationStats) {
        siemMigrations.rules.telemetry.reportSetupMigrationOpen({ isFirstMigration: false });
      }
      // Reported once per canvas open, like the Upload rules panel.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const [missingCapabilities] = useState(() =>
      siemMigrations.rules.getMissingCapabilities('all')
    );

    const onMigrationCreated = useCallback(
      (createdMigrationStats: RuleMigrationStats) => linkMigration(createdMigrationStats.id),
      [linkMigration]
    );

    const {
      bodyProps,
      migrationStats,
      isRetry,
      isStartLoading,
      onTranslateButtonClick,
      startMigrationModal,
    } = useRuleMigrationDataInput({
      initialMigrationStats,
      onMigrationCreated,
      onStartCompleted,
    });
    migrationNameRef.current = migrationStats?.name ?? '';

    const hasMigration = !!migrationStats?.id;
    const canTranslate = missingCapabilities.length === 0;
    useEffect(() => {
      registerActionButtons([
        {
          label: isRetry ? i18n.RETRY_TRANSLATION : i18n.TRANSLATE,
          icon: 'play',
          type: ActionButtonType.PRIMARY,
          color: 'primary',
          disabled: !hasMigration || !canTranslate || isStartLoading,
          disabledReason: !canTranslate
            ? i18n.MISSING_CAPABILITIES_REASON
            : hasMigration
            ? undefined
            : i18n.TRANSLATE_DISABLED_REASON,
          handler: onTranslateButtonClick,
        },
      ]);
    }, [
      registerActionButtons,
      isRetry,
      hasMigration,
      canTranslate,
      isStartLoading,
      onTranslateButtonClick,
    ]);

    return (
      <>
        {startMigrationModal}
        <MissingPrivilegesCallOut />
        {!canTranslate && (
          <>
            <KbnWarningCallout
              announceOnMount
              size="s"
              title={i18n.MISSING_CAPABILITIES_TITLE}
              data-test-subj="createRuleMigrationCanvasMissingCapabilities"
            >
              <ul>
                {missingCapabilities.map(({ capability, description }) => (
                  <li key={capability}>{description}</li>
                ))}
              </ul>
            </KbnWarningCallout>
            <EuiSpacer size="m" />
          </>
        )}
        <RuleMigrationDataInputBody {...bodyProps} />
      </>
    );
  }
);
CreateRuleMigrationWizard.displayName = 'CreateRuleMigrationWizard';

type LinkedMigration =
  | { state: 'none' }
  | { state: 'loading' }
  | { state: 'found'; stats: RuleMigrationStats }
  | { state: 'notFound' }
  | { state: 'error' };

const isNotFound = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'body' in error &&
  typeof error.body === 'object' &&
  error.body !== null &&
  'statusCode' in error.body &&
  error.body.statusCode === 404;

const useLinkedMigration = (migrationId?: string): LinkedMigration => {
  const [linked, setLinked] = useState<LinkedMigration>(
    migrationId ? { state: 'loading' } : { state: 'none' }
  );
  useEffect(() => {
    if (!migrationId) {
      return;
    }
    const abortController = new AbortController();
    getRuleMigrationStats({ migrationId, signal: abortController.signal })
      .then((stats) => setLinked({ state: 'found', stats }))
      .catch((error: unknown) => {
        if (!abortController.signal.aborted) {
          setLinked(isNotFound(error) ? { state: 'notFound' } : { state: 'error' });
        }
      });
    return () => abortController.abort();
  }, [migrationId]);
  return linked;
};

const OpenMigrationButton = React.memo<{ migrationId: string }>(({ migrationId }) => (
  <SecuritySolutionLinkButton deepLinkId={SecurityPageName.siemMigrationsRules} path={migrationId}>
    {i18n.OPEN_MIGRATION}
  </SecuritySolutionLinkButton>
));
OpenMigrationButton.displayName = 'OpenMigrationButton';

export interface CreateRuleMigrationCanvasContentProps {
  /** `attachment.origin`: the migration created from this card, if any. */
  migrationId?: string;
  callbacks: WizardCallbacks;
}

/**
 * The linked migration is read once, when the canvas mounts. `updateOrigin` changes
 * `attachment.origin` while the wizard is running; following it would refetch and restart the
 * wizard mid-flow.
 */
export const CreateRuleMigrationCanvasContent = React.memo<CreateRuleMigrationCanvasContentProps>(
  ({ migrationId, callbacks }) => {
    const [linkedMigrationId] = useState(migrationId);
    const linked = useLinkedMigration(linkedMigrationId);

    switch (linked.state) {
      case 'loading':
        return (
          <EuiFlexGroup justifyContent="center">
            <EuiFlexItem grow={false}>
              <EuiLoadingSpinner size="l" />
            </EuiFlexItem>
          </EuiFlexGroup>
        );
      case 'error':
        return <KbnDangerCallout title={i18n.LOAD_MIGRATION_ERROR} />;
      case 'notFound':
        return (
          <>
            <KbnInfoCallout size="s" title={i18n.MIGRATION_NOT_FOUND} />
            <EuiSpacer size="m" />
            <CreateRuleMigrationWizard callbacks={callbacks} />
          </>
        );
      case 'found': {
        const { stats } = linked;
        if (RESUMABLE_STATUSES.has(stats.status)) {
          return <CreateRuleMigrationWizard initialMigrationStats={stats} callbacks={callbacks} />;
        }
        const openMigrationButton = <OpenMigrationButton migrationId={stats.id} />;
        return stats.status === SiemMigrationTaskStatus.RUNNING ? (
          <KbnInfoCallout
            title={i18n.MIGRATION_RUNNING}
            data-test-subj="createRuleMigrationCanvasRunning"
          >
            {openMigrationButton}
          </KbnInfoCallout>
        ) : (
          <KbnSuccessCallout
            title={i18n.MIGRATION_FINISHED}
            data-test-subj="createRuleMigrationCanvasFinished"
          >
            {openMigrationButton}
          </KbnSuccessCallout>
        );
      }
      case 'none':
        return <CreateRuleMigrationWizard callbacks={callbacks} />;
    }
  }
);
CreateRuleMigrationCanvasContent.displayName = 'CreateRuleMigrationCanvasContent';
