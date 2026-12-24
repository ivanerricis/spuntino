/**
 * The attribution an admin writes is shown to everybody and Leaflet takes it as HTML: only text and https links
 * are kept, everything else becomes its text.
 */
export function safeAttribution(html: string): string {
  const out = document.createElement('div');
  const copy = (from: Node, to: HTMLElement) => {
    for (const node of from.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        to.append(node.textContent ?? '');
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as Element;
        if (['script', 'style', 'template'].includes(el.localName)) continue;
        const href = el.localName === 'a' ? (el.getAttribute('href') ?? '').trim() : '';
        if (/^https:\/\//i.test(href)) {
          const link = document.createElement('a');
          link.href = href;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          copy(el, link);
          to.append(link);
        } else copy(el, to);
      }
    }
  };
  // An inert document: nothing in it loads or runs.
  copy(new DOMParser().parseFromString(html, 'text/html').body, out);
  return out.innerHTML;
}
