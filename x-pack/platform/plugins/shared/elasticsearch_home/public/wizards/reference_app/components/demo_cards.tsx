/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCard, EuiFlexGroup, EuiFlexItem, EuiListGroup } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

export interface ReferenceAppDemo {
  id: 'semantic' | 'multimodal' | 'rag';
  title: string;
  description: string;
  features: string[];
  directory: string; // path inside the cloned search-reference repository
  setupDescription: string;
  thingsToTry: string[];
}

const SEMANTIC_DEMO: ReferenceAppDemo = {
  id: 'semantic',
  title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.semantic.title', {
    defaultMessage: 'Semantic search',
  }),
  description: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.semantic.description', {
    defaultMessage: 'Auto-generated sections, full text, semantic and hybrid search.',
  }),
  features: [
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.semantic.textModesLabel', {
      defaultMessage: 'Text, semantic and hybrid modes',
    }),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.semantic.summaryLabel', {
      defaultMessage: 'AI summary of top results',
    }),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.semantic.queryInspectorLabel', {
      defaultMessage: 'Query inspector',
    }),
  ],
  directory: 'use-cases/semantic/demo',
  setupDescription: i18n.translate(
    'xpack.elasticsearchHome.referenceAppWizard.semantic.setupDescription',
    {
      defaultMessage:
        "From the repository root, install the demo, load the sample data into Elasticsearch, and start the app. Search works without a chat model. To turn on the AI summary, set one up in the app's Dev mode.",
    }
  ),
  thingsToTry: [
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.semantic.searchDescription', {
      defaultMessage: 'Search "stormy sea" and compare the semantic matches.',
    }),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.semantic.missingWordsDescription', {
      defaultMessage: 'Try a query whose words do not appear in the catalog.',
    }),
  ],
};

export const MULTIMODAL_DEMO: ReferenceAppDemo = {
  id: 'multimodal',
  title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.multimodal.title', {
    defaultMessage: 'Multimodal search',
  }),
  description: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.multimodal.description', {
    defaultMessage: 'Search across text and images, including reverse-image search.',
  }),
  features: [
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.multimodal.textAndImageLabel', {
      defaultMessage: 'Text and image search',
    }),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.multimodal.reverseImageLabel', {
      defaultMessage: 'Reverse image search',
    }),
  ],
  directory: 'use-cases/multimodal/demo',
  setupDescription: i18n.translate(
    'xpack.elasticsearchHome.referenceAppWizard.multimodal.setupDescription',
    {
      defaultMessage:
        'From the repository root, install the demo, load the sample data into Elasticsearch, and start the app.',
    }
  ),
  thingsToTry: [
    i18n.translate(
      'xpack.elasticsearchHome.referenceAppWizard.multimodal.bronzeHelmetDescription',
      {
        defaultMessage: 'Search "bronze helmet" and read the image matches.',
      }
    ),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.multimodal.uploadImageDescription', {
      defaultMessage: 'Upload an image and find similar objects.',
    }),
  ],
};

const RAG_DEMO: ReferenceAppDemo = {
  id: 'rag',
  title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.rag.title', {
    defaultMessage: 'Retrieval-augmented generation',
  }),
  description: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.rag.description', {
    defaultMessage:
      'Answers from the semantic index, with citations, reranked retrieval, and generations from your model provider.',
  }),
  features: [
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.rag.citedAnswersLabel', {
      defaultMessage: 'Cited answers',
    }),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.rag.rerankedRetrievalLabel', {
      defaultMessage: 'Reranked retrieval',
    }),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.rag.modelProviderLabel', {
      defaultMessage: 'Your model provider',
    }),
  ],
  directory: 'use-cases/rag/demo',
  setupDescription: i18n.translate(
    'xpack.elasticsearchHome.referenceAppWizard.rag.setupDescription',
    {
      defaultMessage:
        "From the repository root, install the demo, load the sample data into Elasticsearch, and start the app. If your project can't use an Elastic-managed model, setup asks for a model provider and API key.",
    }
  ),
  thingsToTry: [
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.rag.askQuestionDescription', {
      defaultMessage: 'Ask a question about an artwork and read the cited answer.',
    }),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.rag.compareSourcesDescription', {
      defaultMessage: 'Compare the cited sources with the search results.',
    }),
  ],
};

export const DemoCards = ({
  selectedId,
  onSelect,
  telemetryPrefix,
}: {
  selectedId: ReferenceAppDemo['id'];
  onSelect: (demo: ReferenceAppDemo) => void;
  telemetryPrefix: string;
}) => {
  return (
    <EuiFlexGroup gutterSize="m" alignItems="stretch">
      {[SEMANTIC_DEMO, MULTIMODAL_DEMO, RAG_DEMO].map((demo) => {
        const isSelected = demo.id === selectedId;
        return (
          <EuiFlexItem key={demo.id}>
            <EuiCard
              title={demo.title}
              titleElement="h3"
              titleSize="xs"
              description={demo.description}
              textAlign="left"
              display={isSelected ? 'plain' : 'subdued'}
              hasBorder={isSelected}
              data-telemetry-id={`${telemetryPrefix}-demo-${demo.id}`}
              selectable={{
                onClick: () => onSelect(demo),
                isSelected,
                'data-test-subj': `elasticsearchHomeReferenceAppDemo-${demo.id}`,
              }}
            >
              <EuiListGroup
                maxWidth={false}
                wrapText
                color="text"
                listItems={demo.features.map((label) => ({ label, iconType: 'check' }))}
              />
            </EuiCard>
          </EuiFlexItem>
        );
      })}
    </EuiFlexGroup>
  );
};
