/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { css } from '@emotion/react';
import { useLocation } from 'react-router-dom';
import useObservable from 'react-use/lib/useObservable';
import { useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { SecondaryAppHeaderScope } from '@kbn/app-header';
import type { CoreStart } from '@kbn/core/public';
import { parseConversationPath } from './conversation_path';
import { LastLocationTracker, toAppLocation } from './last_location_tracker';
import { openAppLocation, type AppLocation } from './open_app_location';
import { useSecondarySlot } from './secondary_slot_context';

const strings = {
  resumeTitle: (title: string) =>
    i18n.translate('xpack.agentBuilder.secondary.resume.title', {
      defaultMessage: 'This conversation left off in {title}',
      values: { title },
    }),
  resume: (title: string) =>
    i18n.translate('xpack.agentBuilder.secondary.resume.button', {
      defaultMessage: 'Return to {title}',
      values: { title },
    }),
};

interface SecondaryFrameProps {
  coreStart: CoreStart;
  children: ReactNode;
}

/** Offers returning the primary app to where the open conversation left off. */
const ResumeCallout = ({
  coreStart,
  location,
  onReturn,
  onDismiss,
}: {
  coreStart: CoreStart;
  location: AppLocation;
  onReturn: () => void;
  onDismiss: () => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const applications = useObservable(coreStart.application.applications$);
  const appTitle = applications?.get(location.appId)?.title ?? location.appId;

  return (
    <KbnInfoCallout
      size="s"
      title={strings.resumeTitle(appTitle)}
      onDismiss={onDismiss}
      actionProps={{
        primary: {
          children: strings.resume(appTitle),
          onClick: onReturn,
          'data-test-subj': 'agentBuilderSecondaryResumeButton',
        },
      }}
      css={css({ margin: `${euiTheme.size.s} ${euiTheme.size.m} 0` })}
      data-test-subj="agentBuilderSecondaryResumeCallout"
    />
  );
};

/** Frames the Agent Builder app in the secondary slot, with the resume callout. */
export const SecondaryFrame = ({ coreStart, children }: SecondaryFrameProps) => {
  const secondary = useSecondarySlot();
  const { pathname } = useLocation();
  const { conversationId } = parseConversationPath(pathname);
  const tracker = useMemo(() => new LastLocationTracker(), []);
  const primaryLocation = useRef<AppLocation | undefined>();
  const [resumeTo, setResumeTo] = useState<AppLocation>();

  // Subscribed before the conversation effect, so the first location is known when it runs.
  useEffect(() => {
    if (!secondary) return;
    const subscription = secondary.params.primaryApp$.subscribe((primaryApp) => {
      primaryLocation.current = toAppLocation(primaryApp);
      if (!tracker.locationChanged(primaryLocation.current)) setResumeTo(undefined);
    });
    return () => subscription.unsubscribe();
  }, [secondary, tracker]);

  useEffect(() => {
    setResumeTo(tracker.enterConversation(conversationId, primaryLocation.current));
  }, [conversationId, tracker]);

  if (!secondary) return <>{children}</>;

  return (
    <div
      css={css({ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 })}
      data-test-subj="agentBuilderSecondaryFrame"
    >
      {resumeTo && (
        <ResumeCallout
          coreStart={coreStart}
          location={resumeTo}
          onReturn={() => openAppLocation(coreStart.application, resumeTo)}
          onDismiss={() => {
            tracker.dismiss(primaryLocation.current);
            setResumeTo(undefined);
          }}
        />
      )}
      <div css={css({ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' })}>
        <SecondaryAppHeaderScope>{children}</SecondaryAppHeaderScope>
      </div>
    </div>
  );
};
