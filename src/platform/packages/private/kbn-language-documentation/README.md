# @kbn/language-documentation

In-app documentation for a language: a searchable navigation and the documentation content. The
components are generic and take the sections to show; each language owns its sections (the ES|QL
ones live in `@kbn/esql-editor`).

## Sections

```ts
interface LanguageDocumentationSections {
  // The first group is the introduction: its content is `initialSection`, not its items.
  groups: Array<{
    label: string;
    description?: string;
    items: Array<{
      label: string;
      description: { markdownContent: string; openLinksInNewTab?: boolean };
      preview?: boolean; // shows a "Technical Preview" badge
      license?: MultipleLicenseInfo; // shows a badge per required license
    }>;
  }>;
  initialSection: JSX.Element;
}
```

## As a popover (Lens formulas, Streams math expressions)

A two-column layout: the navigation lists every group, and the content shows every section.

```tsx
<LanguageDocumentationPopover
  language="Formula"
  sections={documentationSections}
  isHelpMenuOpen={isHelpMenuOpen}
  onHelpMenuVisibilityChange={setIsHelpMenuOpen}
/>
```

`LanguageDocumentationPopoverContent` renders the same content without the popover.

## As a flyout (ES|QL editor)

The sections are loaded the first time the flyout opens, and the search filters the content. In
the examples below, `getESQLDocsSections` is the ES|QL editor's own loader, which imports the ES|QL
sections in their own chunk.

```tsx
<LanguageDocumentationFlyout
  loadSections={getESQLDocsSections}
  title="ES|QL quick reference"
  linkToDocumentation={docLinks.links.query.queryESQL}
  linkToDocumentationLabel="View full ES|QL documentation"
  searchInDescription
  isHelpMenuOpen={isHelpMenuOpen}
  onHelpMenuVisibilityChange={setIsHelpMenuOpen}
/>
```

## As an inline component (ES|QL editor in inline editing)

```tsx
<LanguageDocumentationInline loadSections={getESQLDocsSections} height={300} searchInDescription />
```
