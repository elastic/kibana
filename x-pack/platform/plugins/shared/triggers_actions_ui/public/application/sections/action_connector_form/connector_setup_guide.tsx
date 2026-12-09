/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiMarkdownFormat,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getConnectorSetupGuide } from '@kbn/connector-specs';

export function useConnectorSetupGuide({
  actionTypeId,
  enabled = true,
  buttonTestSubj,
  flyoutTestSubj,
  managedFlyoutTitle,
}: {
  actionTypeId: string | undefined;
  enabled?: boolean;
  buttonTestSubj: string;
  flyoutTestSubj: string;
  managedFlyoutTitle: string;
}) {
  const setupGuide = enabled && actionTypeId ? getConnectorSetupGuide(actionTypeId) : undefined;
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);
  const historyKeyRef = useRef(Symbol('connector-flyout'));
  const titleId = useGeneratedHtmlId({ prefix: 'connectorSetupGuideTitle' });

  useEffect(() => {
    setIsOpen(false);
  }, [setupGuide]);

  const managedFlyoutProps = useMemo(
    () =>
      setupGuide
        ? {
            session: 'start' as const,
            historyKey: historyKeyRef.current,
            // EUI registers a managed flyout under its title (`flyoutMenuProps.title`, else the
            // changing `aria-label`). A new title re-registers it, and it then loses its measured
            // width, so the setup guide would open behind it instead of beside it.
            flyoutMenuProps: { title: managedFlyoutTitle },
          }
        : {},
    [setupGuide, managedFlyoutTitle]
  );

  const settingsTitleAction = useMemo(
    () =>
      setupGuide ? (
        <EuiButtonEmpty
          size="xs"
          iconType="documentation"
          onClick={open}
          data-test-subj={buttonTestSubj}
        >
          {setupGuide.buttonLabel}
        </EuiButtonEmpty>
      ) : undefined,
    [setupGuide, open, buttonTestSubj]
  );

  const setupGuideFlyout =
    setupGuide && isOpen ? (
      <EuiFlyout
        session="inherit"
        historyKey={historyKeyRef.current}
        size="s"
        onClose={close}
        aria-labelledby={titleId}
        data-test-subj={flyoutTestSubj}
      >
        <EuiFlyoutHeader hasBorder>
          <EuiTitle size="m">
            <h2 id={titleId}>{setupGuide.title}</h2>
          </EuiTitle>
        </EuiFlyoutHeader>
        <EuiFlyoutBody>
          <EuiMarkdownFormat textSize="s">{setupGuide.content}</EuiMarkdownFormat>
        </EuiFlyoutBody>
      </EuiFlyout>
    ) : null;

  return {
    hasSetupGuide: setupGuide != null,
    closeSetupGuide: close,
    managedFlyoutProps,
    settingsTitleAction,
    setupGuideFlyout,
  };
}
