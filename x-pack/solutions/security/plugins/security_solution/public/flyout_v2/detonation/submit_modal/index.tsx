/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useMemo, useState } from 'react';
import {
  EuiAccordion,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiFieldText,
  EuiFilePicker,
  EuiFlexGroup,
  EuiFlexItem,
  EuiForm,
  EuiIcon,
  EuiFormRow,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiPanel,
  EuiSpacer,
  EuiSelect,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { KbnInfoCallout } from '@kbn/ui-callout';
import * as i18n from './translations';

export const DETONATE_SUBMIT_MODAL_TEST_ID = 'detonateSubmitModal';

export interface DetonateSample {
  /** File name from the alert, when known. */
  fileName: string;
  /** SHA-256 from the alert, when known. */
  sha256: string;
  /** Host the alert fired on, when known. */
  hostName: string;
  /** Whether the file already has a detonation report. */
  isDetonated?: boolean;
}

type SampleSource = 'upload' | 'url';

const SOURCE_OPTIONS = [
  { id: 'upload', label: i18n.SOURCE_UPLOAD },
  { id: 'url', label: i18n.SOURCE_URL },
];

const OS_OPTIONS = [
  { value: 'windows11', text: 'Windows 11 x64' },
  { value: 'windows10', text: 'Windows 10 x64' },
  { value: 'ubuntu', text: 'Ubuntu 22.04' },
];

export interface DetonateSubmitModalProps {
  /**
   * Sample details read from the alert, used to prefill the form. When omitted, the modal is
   * standalone and lets the user upload a file or enter a URL instead.
   */
  sample?: DetonateSample;
  onClose: () => void;
  /** Called when the form is submitted. */
  onSubmit: () => void;
  /** Called when the user wants to see the existing analysis of the file. */
  onSeeAnalysis?: () => void;
}

/**
 * Modal to submit a sample for detonation. Prototype: nothing is sent anywhere, submitting just
 * calls `onSubmit`.
 */
export const DetonateSubmitModal = memo(
  ({ sample: initialSample, onClose, onSubmit, onSeeAnalysis }: DetonateSubmitModalProps) => {
    // Removing the sample from the alert switches the form to uploading a file or entering a URL.
    const [isSampleRemoved, setIsSampleRemoved] = useState(false);
    const sample = isSampleRemoved ? undefined : initialSample;
    const modalTitleId = useGeneratedHtmlId({ prefix: 'detonateSubmitModalTitle' });
    const advancedOptionsId = useGeneratedHtmlId({ prefix: 'detonateAdvancedOptions' });
    const [os, setOs] = useState('windows11');
    const [source, setSource] = useState<SampleSource>('upload');
    const [url, setUrl] = useState('');
    const [hasFile, setHasFile] = useState(false);

    const isValid = useMemo(() => {
      if (sample) return true;
      return source === 'url' ? url.trim().length > 0 : hasFile;
    }, [sample, source, url, hasFile]);

    const handleSubmit = useCallback(
      (event: React.FormEvent) => {
        event.preventDefault();
        if (isValid) {
          onSubmit();
        }
      },
      [isValid, onSubmit]
    );

    return (
      <EuiModal
        onClose={onClose}
        aria-labelledby={modalTitleId}
        maxWidth={560}
        data-test-subj={DETONATE_SUBMIT_MODAL_TEST_ID}
      >
        <EuiModalHeader>
          <EuiModalHeaderTitle id={modalTitleId}>{i18n.MODAL_TITLE}</EuiModalHeaderTitle>
        </EuiModalHeader>
        <EuiModalBody>
          <EuiText size="s" color="subdued">
            {i18n.MODAL_DESCRIPTION}
          </EuiText>
          <EuiSpacer size="m" />
          <EuiPanel
            color="subdued"
            hasBorder
            hasShadow={false}
            paddingSize="m"
            data-test-subj="detonateDefendBanner"
          >
            <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false} css={{ width: 48, height: 48 }}>
                <EuiIcon type="logoSecurity" size="xxl" aria-hidden={true} css={{ width: '100%', height: '100%' }} />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiText size="s">{i18n.DEFEND_BANNER_TEXT}</EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiPanel>
          <EuiSpacer size="s" />
          <KbnInfoCallout
            size="s"
            text={<p>{i18n.PROCESSING_TIME}</p>}
            data-test-subj="detonateProcessingTime"
          />
          <EuiSpacer size="m" />
          <EuiForm component="form" id="detonateSubmitForm" onSubmit={handleSubmit}>
            {sample ? (
              <EuiPanel
                hasShadow={false}
                paddingSize="l"
                color="transparent"
                css={({ euiTheme }) => ({
                  border: `1px dashed ${euiTheme.colors.darkShade}`,
                  borderRadius: euiTheme.border.radius.medium,
                })}
                data-test-subj="detonateSamplePanel"
              >
                <EuiFlexGroup
                  direction="column"
                  alignItems="center"
                  gutterSize="s"
                  responsive={false}
                >
                  <EuiFlexItem grow={false}>
                    <svg
                      width="24"
                      height="24"
                      viewBox="0 0 16 16"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <path d="M8.354.646a.5.5 0 0 0-.708 0l-3 3a.5.5 0 1 0 .708.708L7.5 1.707V10.5a.5.5 0 0 0 1 0V1.707l2.646 2.647a.5.5 0 0 0 .708-.708l-3-3ZM1 11.5a.5.5 0 0 1 .5.5v2h13v-2a.5.5 0 0 1 1 0v2.5a.5.5 0 0 1-.5.5H1a.5.5 0 0 1-.5-.5V12a.5.5 0 0 1 .5-.5Z" />
                    </svg>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiText size="s" textAlign="center" title={sample.sha256}>
                      <strong data-test-subj="detonateSampleFileName">{sample.fileName}</strong>
                    </EuiText>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiButtonEmpty
                      size="xs"
                      flush="both"
                      onClick={() => setIsSampleRemoved(true)}
                      data-test-subj="detonateRemoveSample"
                    >
                      {i18n.REMOVE}
                    </EuiButtonEmpty>
                  </EuiFlexItem>
                </EuiFlexGroup>

                {sample.isDetonated && (
                  <>
                    <EuiSpacer size="m" />
                    <KbnInfoCallout
                      size="s"
                      title={i18n.ALREADY_DETONATED_TITLE}
                      text={<p>{i18n.ALREADY_DETONATED_TEXT}</p>}
                      actionProps={{
                        primary: {
                          children: i18n.SEE_ANALYSIS,
                          onClick: onSeeAnalysis ?? onClose,
                          'data-test-subj': 'detonateSeeAnalysis',
                        },
                      }}
                      data-test-subj="detonateAlreadyDetonatedCallout"
                    />
                  </>
                )}
              </EuiPanel>
            ) : (
              <>
                <EuiFormRow label={i18n.SAMPLE_SOURCE} fullWidth>
                  <EuiButtonGroup
                    legend={i18n.SAMPLE_SOURCE}
                    options={SOURCE_OPTIONS}
                    idSelected={source}
                    onChange={(id) => setSource(id as SampleSource)}
                    buttonSize="compressed"
                    isFullWidth
                    data-test-subj="detonateSampleSource"
                  />
                </EuiFormRow>
                <EuiSpacer size="m" />
                {source === 'upload' ? (
                  <EuiFormRow fullWidth>
                    <EuiFilePicker
                      fullWidth
                      initialPromptText={i18n.UPLOAD_PROMPT}
                      onChange={(files) => setHasFile(Boolean(files && files.length > 0))}
                      data-test-subj="detonateFilePicker"
                    />
                  </EuiFormRow>
                ) : (
                  <EuiFormRow label={i18n.URL_LABEL} fullWidth>
                    <EuiFieldText
                      fullWidth
                      placeholder={i18n.URL_PLACEHOLDER}
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      data-test-subj="detonateSampleUrl"
                    />
                  </EuiFormRow>
                )}
              </>
            )}
            <EuiSpacer size="m" />
            <EuiAccordion
              id={advancedOptionsId}
              buttonContent={<EuiText size="s">{i18n.ADVANCED_OPTIONS}</EuiText>}
              paddingSize="s"
              css={({ euiTheme }) => ({
                '.euiAccordion__button, .euiAccordion__button:hover, .euiAccordion__button .euiText, .euiAccordion__arrow':
                  { color: euiTheme.colors.primaryText },
              })}
              data-test-subj="detonateAdvancedOptions"
            >
              <EuiFormRow label={i18n.OPERATING_SYSTEM} fullWidth>
                <EuiSelect
                  fullWidth
                  options={OS_OPTIONS}
                  value={os}
                  onChange={(e) => setOs(e.target.value)}
                  data-test-subj="detonateOperatingSystem"
                />
              </EuiFormRow>
            </EuiAccordion>
          </EuiForm>

        </EuiModalBody>
        <EuiModalFooter>
          <EuiButtonEmpty onClick={onClose} data-test-subj="detonateCancel">
            {i18n.CANCEL}
          </EuiButtonEmpty>
          <EuiButton
            type="submit"
            form="detonateSubmitForm"
            fill
            isDisabled={!isValid}
            data-test-subj="detonateSubmit"
          >
            {i18n.SUBMIT}
          </EuiButton>
        </EuiModalFooter>
      </EuiModal>
    );
  }
);

DetonateSubmitModal.displayName = 'DetonateSubmitModal';
