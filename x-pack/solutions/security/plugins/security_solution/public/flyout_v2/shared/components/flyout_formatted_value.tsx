/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React, { Component, memo, useCallback, useEffect, useState } from 'react';
import { EuiImage, EuiLink } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { DataTableRecord } from '@kbn/discover-utils';
import type { DataView } from '@kbn/data-views-plugin/public';
import type { FlyoutTabId } from '../../../common/lib/telemetry';
import { isUrlInvalid } from '../../../common/utils/validators';
import type { FlyoutFieldFormat } from '../utils/get_flyout_field_format';
import { useFormattedValueTelemetry } from '../hooks/use_formatted_value_telemetry';

/**
 * Maximum decoded image size (3 MB), expressed as base64 characters.
 */
export const MAX_IMAGE_BASE64_LENGTH = Math.ceil((3 * 1024 * 1024 * 4) / 3);

/**
 * Maximum thumbnail width and height, in pixels. Clicking the thumbnail opens the full-size image.
 */
export const MAX_IMAGE_DISPLAY_SIZE = 240;

const BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

const imageAltText = (fieldName: string) =>
  i18n.translate('xpack.securitySolution.flyout.formattedValue.imageAltText', {
    defaultMessage: 'Image from the {fieldName} field',
    values: { fieldName },
  });

export const FLYOUT_FORMATTED_VALUE_TEST_ID = 'securitySolutionFlyoutFormattedValue';
export const FLYOUT_FORMATTED_LINK_TEST_ID = 'securitySolutionFlyoutFormattedLink';
export const FLYOUT_FORMATTED_IMAGE_TEST_ID = 'securitySolutionFlyoutFormattedImage';

export interface FlyoutFormattedValueProps {
  /**
   * Name of the field being rendered
   */
  fieldName: string;
  /**
   * How to render the value, as returned by getFlyoutFieldFormat
   */
  format: FlyoutFieldFormat;
  /**
   * Raw value of the field, before any string conversion
   */
  value: unknown;
  /**
   * Document the value comes from, used for search highlights
   */
  hit: DataTableRecord;
  /**
   * Data view the formatter comes from
   */
  dataView?: DataView;
  /**
   * Tab the value is rendered in, for telemetry
   */
  tabId: FlyoutTabId;
  /**
   * Rendered when the value cannot be formatted
   */
  fallback: ReactNode;
}

const isValidTrustedLink = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && !isUrlInvalid(value);

const isValidImage = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= MAX_IMAGE_BASE64_LENGTH && BASE64_REGEX.test(value);

const isValidValue = (format: FlyoutFieldFormat, value: unknown): boolean => {
  switch (format.kind) {
    case 'trustedLink':
      return isValidTrustedLink(value);
    case 'image':
      return isValidImage(value);
    case 'blocked':
      return false;
    default:
      return value != null;
  }
};

interface FormattedValueErrorBoundaryProps {
  fallback: ReactNode;
  onError: () => void;
  children: ReactNode;
}

class FormattedValueErrorBoundary extends Component<
  FormattedValueErrorBoundaryProps,
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

interface FlyoutImageProps {
  src: string;
  alt: string;
  fallback: ReactNode;
  onLoad: () => void;
  onLoadError: () => void;
}

/**
 * Load errors (for example base64 that is not an image) don't reach the error boundary.
 */
const FlyoutImage = ({ src, alt, fallback, onLoad, onLoadError }: FlyoutImageProps) => {
  const [hasError, setHasError] = useState(false);
  const onError = useCallback(() => {
    setHasError(true);
    onLoadError();
  }, [onLoadError]);

  if (hasError) {
    return <>{fallback}</>;
  }

  return (
    <EuiImage
      src={src}
      alt={alt}
      size={MAX_IMAGE_DISPLAY_SIZE}
      allowFullScreen
      onLoad={onLoad}
      onError={onError}
      data-test-subj={FLYOUT_FORMATTED_IMAGE_TEST_ID}
    />
  );
};

interface FormattedContentProps extends Omit<FlyoutFormattedValueProps, 'tabId'> {
  onRendered: () => void;
  onImageLoadError: () => void;
}

const FormattedContent = ({
  fieldName,
  format,
  value,
  hit,
  dataView,
  fallback,
  onRendered,
  onImageLoadError,
}: FormattedContentProps) => {
  // Skipped when the error boundary catches; images report on load.
  useEffect(() => {
    if (format.kind !== 'image') {
      onRendered();
    }
  }, [format.kind, onRendered]);

  if (format.kind === 'trustedLink') {
    // Clicks are reported through linkContainerRef in FlyoutFormattedValue.
    return (
      <EuiLink
        href={String(value)}
        target="_blank"
        rel="noopener noreferrer"
        external
        data-test-subj={FLYOUT_FORMATTED_LINK_TEST_ID}
      >
        {String(value)}
      </EuiLink>
    );
  }

  if (format.kind === 'image') {
    const src = `data:${format.mimeType};base64,${String(value)}`;
    return (
      <FlyoutImage
        key={src}
        src={src}
        alt={imageAltText(fieldName)}
        fallback={fallback}
        onLoad={onRendered}
        onLoadError={onImageLoadError}
      />
    );
  }

  if (format.kind === 'text') {
    return (
      <>
        {format.formatter.convertToReact(value, {
          field: dataView?.fields.getByName(fieldName) ?? { name: fieldName },
          hit: hit.raw,
        })}
      </>
    );
  }

  return null;
};

/**
 * Renders a field value with a data view formatter, a safe data URI image or a trusted ECS link.
 * Renders the fallback whenever the formatter is blocked or the value cannot be rendered safely.
 */
export const FlyoutFormattedValue = memo(
  ({ fieldName, format, value, hit, dataView, tabId, fallback }: FlyoutFormattedValueProps) => {
    const isValid = isValidValue(format, value);
    const { onRendered, onRenderError, onImageLoadError, linkContainerRef } =
      useFormattedValueTelemetry({ fieldName, format, hit, tabId, isValid });

    if (!isValid) {
      return <>{fallback}</>;
    }

    return (
      <FormattedValueErrorBoundary fallback={fallback} onError={onRenderError}>
        <span data-test-subj={FLYOUT_FORMATTED_VALUE_TEST_ID} ref={linkContainerRef}>
          <FormattedContent
            fieldName={fieldName}
            format={format}
            value={value}
            hit={hit}
            dataView={dataView}
            fallback={fallback}
            onRendered={onRendered}
            onImageLoadError={onImageLoadError}
          />
        </span>
      </FormattedValueErrorBoundary>
    );
  }
);

FlyoutFormattedValue.displayName = 'FlyoutFormattedValue';
