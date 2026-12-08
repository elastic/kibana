/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiAccordion,
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiSpacer,
  EuiTitle,
  copyToClipboard,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useCallback, useState } from 'react';
import { useDiscoveryGraphSettings } from './settings_context';
import { ColorsSection } from './sections/colors_section';
import { DebugSection } from './sections/debug_section';
import { GeometrySection } from './sections/geometry_section';
import { LabelsSection } from './sections/labels_section';
import { LayoutSection } from './sections/layout_section';

const COPY_CONFIRM_MS = 2000;

export const DiscoveryGraphSettingsFlyout = ({
  onClose,
}: {
  onClose: () => void;
}): React.ReactElement => {
  const flyoutTitleId = useGeneratedHtmlId({ prefix: 'contextDiscoveryGraphSettingsFlyout' });
  const layoutAccordionId = useGeneratedHtmlId({ prefix: 'contextDiscoveryGraphSettingsLayout' });
  const geometryAccordionId = useGeneratedHtmlId({
    prefix: 'contextDiscoveryGraphSettingsGeometry',
  });
  const colorsAccordionId = useGeneratedHtmlId({ prefix: 'contextDiscoveryGraphSettingsColors' });
  const labelsAccordionId = useGeneratedHtmlId({ prefix: 'contextDiscoveryGraphSettingsLabels' });
  const debugAccordionId = useGeneratedHtmlId({ prefix: 'contextDiscoveryGraphSettingsDebug' });

  const { settings, resetSettings } = useDiscoveryGraphSettings();

  const copyLabelDefault = i18n.translate(
    'xpack.contextEngine.discoveryGraph.settings.copyJsonLabel',
    { defaultMessage: 'Copy settings as JSON' }
  );
  const copyLabelCopied = i18n.translate(
    'xpack.contextEngine.discoveryGraph.settings.copyJsonCopiedLabel',
    { defaultMessage: 'Copied!' }
  );
  const [copyButtonLabel, setCopyButtonLabel] = useState(copyLabelDefault);

  const handleCopySettings = useCallback(() => {
    const copied = copyToClipboard(JSON.stringify(settings, null, 2));
    if (!copied) {
      return;
    }
    setCopyButtonLabel(copyLabelCopied);
    window.setTimeout(() => setCopyButtonLabel(copyLabelDefault), COPY_CONFIRM_MS);
  }, [copyLabelCopied, copyLabelDefault, settings]);

  return (
    <EuiFlyout
      onClose={onClose}
      size="s"
      ownFocus={false}
      outsideClickCloses={false}
      aria-labelledby={flyoutTitleId}
      data-test-subj="contextDiscoveryGraphSettingsFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={flyoutTitleId}>
            {i18n.translate('xpack.contextEngine.discoveryGraph.settings.flyoutTitle', {
              defaultMessage: 'Graph settings',
            })}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>

      <EuiFlyoutBody>
        <EuiAccordion
          id={layoutAccordionId}
          initialIsOpen
          paddingSize="m"
          buttonContent={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.layoutAccordionTitle',
            { defaultMessage: 'Layout' }
          )}
          data-test-subj="contextDiscoveryGraphSettingsLayoutAccordion"
        >
          <EuiSpacer size="m" />
          <LayoutSection />
        </EuiAccordion>

        <EuiSpacer size="s" />

        <EuiAccordion
          id={geometryAccordionId}
          initialIsOpen
          paddingSize="m"
          buttonContent={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.geometryAccordionTitle',
            { defaultMessage: 'Shapes & borders' }
          )}
          data-test-subj="contextDiscoveryGraphSettingsGeometryAccordion"
        >
          <EuiSpacer size="m" />
          <GeometrySection />
        </EuiAccordion>

        <EuiSpacer size="s" />

        <EuiAccordion
          id={colorsAccordionId}
          initialIsOpen
          paddingSize="m"
          buttonContent={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.colorsAccordionTitle',
            { defaultMessage: 'Colors' }
          )}
          data-test-subj="contextDiscoveryGraphSettingsColorsAccordion"
        >
          <EuiSpacer size="m" />
          <ColorsSection />
        </EuiAccordion>

        <EuiSpacer size="s" />

        <EuiAccordion
          id={labelsAccordionId}
          initialIsOpen
          paddingSize="m"
          buttonContent={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.labelsAccordionTitle',
            { defaultMessage: 'Labels' }
          )}
          data-test-subj="contextDiscoveryGraphSettingsLabelsAccordion"
        >
          <EuiSpacer size="m" />
          <LabelsSection />
        </EuiAccordion>

        <EuiSpacer size="s" />

        <EuiAccordion
          id={debugAccordionId}
          initialIsOpen={false}
          paddingSize="m"
          buttonContent={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.debugAccordionTitle',
            { defaultMessage: 'Debug overlays' }
          )}
          data-test-subj="contextDiscoveryGraphSettingsDebugAccordion"
        >
          <EuiSpacer size="m" />
          <DebugSection />
        </EuiAccordion>
      </EuiFlyoutBody>

      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              onClick={resetSettings}
              data-test-subj="contextDiscoveryGraphSettingsReset"
            >
              {i18n.translate('xpack.contextEngine.discoveryGraph.settings.resetLabel', {
                defaultMessage: 'Reset to defaults',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              onClick={handleCopySettings}
              data-test-subj="contextDiscoveryGraphSettingsCopyJson"
            >
              {copyButtonLabel}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
};
