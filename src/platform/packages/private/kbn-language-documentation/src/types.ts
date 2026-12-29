/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
export interface LanguageDocumentationSections {
  /** The first group is the introduction: its content is `initialSection`, not its items. */
  groups: DocumentationGroup[];
  initialSection: JSX.Element;
}

export interface DocumentationGroup {
  label: string;
  description?: string;
  items: DocumentationGroupItem[];
}

export interface DocumentationGroupItem {
  label: string;
  description: { markdownContent: string; openLinksInNewTab?: boolean };
  preview?: boolean;
  license?: MultipleLicenseInfo;
}

export interface LicenseInfo {
  /** The lowercased license name from the ES|QL definitions, such as `platinum`. */
  name: string;
  isSignatureSpecific?: boolean;
  paramsWithLicense?: string[];
}

export interface MultipleLicenseInfo {
  licenses: LicenseInfo[];
  hasMultipleLicenses: boolean;
}
