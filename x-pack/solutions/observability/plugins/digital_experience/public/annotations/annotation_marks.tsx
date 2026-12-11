/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { AnnotationDomainType, LineAnnotation, RectAnnotation } from '@elastic/charts';
import { EuiBadge, EuiIcon, EuiText } from '@elastic/eui';
import { ANNOTATION_TYPE_STYLES } from '../../common/annotations';
import type { ApplicationAnnotation } from '../../common/annotations';
import { useFormatters } from '../hooks/use_formatters';
import { annotationTypeLabel } from './labels';

/** What the hover of an annotation shows: its title, type, time and description. */
export function AnnotationTooltip({ annotation }: { annotation: ApplicationAnnotation }) {
  const { formatDate } = useFormatters();
  const { color } = ANNOTATION_TYPE_STYLES[annotation.type];
  const when =
    annotation.end === undefined
      ? formatDate(annotation.start)
      : `${formatDate(annotation.start)} - ${formatDate(annotation.end)}`;
  return (
    <div
      css={{ padding: 8, maxInlineSize: 280 }}
      data-test-subj="digitalExperienceAnnotationTooltip"
    >
      <EuiBadge color={color}>{annotationTypeLabel(annotation.type)}</EuiBadge>
      <EuiText size="s">
        <strong>{annotation.title}</strong>
      </EuiText>
      <EuiText size="xs" color="subdued">
        {when}
      </EuiText>
      {annotation.description && <EuiText size="xs">{annotation.description}</EuiText>}
    </div>
  );
}

/**
 * The annotations as marks on a time series chart of elastic-charts: a dashed vertical line with
 * an icon for a point in time, a tinted rectangle for a range. Hovering one shows its details. Put
 * it among the chart's children; it draws nothing for an empty list.
 */
export function AnnotationMarks({
  annotations,
}: {
  annotations: readonly ApplicationAnnotation[];
}) {
  return (
    <>
      {annotations.map((annotation) => {
        const { color, icon } = ANNOTATION_TYPE_STYLES[annotation.type];
        const id = `digitalExperienceAnnotation-${annotation.id}`;
        const customTooltip = () => <AnnotationTooltip annotation={annotation} />;
        return annotation.end === undefined ? (
          <LineAnnotation
            key={id}
            id={id}
            domainType={AnnotationDomainType.XDomain}
            dataValues={[{ dataValue: annotation.start, details: annotation.title }]}
            customTooltip={customTooltip}
            marker={<EuiIcon type={icon} color={color} aria-hidden="true" />}
            style={{ line: { stroke: color, strokeWidth: 2, dash: [6, 4], opacity: 0.9 } }}
          />
        ) : (
          <RectAnnotation
            key={id}
            id={id}
            dataValues={[
              { coordinates: { x0: annotation.start, x1: annotation.end }, details: annotation.title },
            ]}
            customTooltip={customTooltip}
            style={{ fill: color, opacity: 0.18, stroke: color, strokeWidth: 1 }}
          />
        );
      })}
    </>
  );
}
