/** The documentation site: Italian at the root, English under /en/ with the same page names (site/). */
const DOCS_URL = 'https://ivanerricis.github.io/spuntino/';

export type DocsPage = '' | 'admin/cloud';

export function docsUrl(language: string, page: DocsPage = ''): string {
  return `${DOCS_URL}${language.startsWith('en') ? 'en/' : ''}${page}`;
}
