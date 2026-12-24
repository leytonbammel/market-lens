/**
 * Escape untrusted user text before passing it into Plotly trace names, legends,
 * hovertemplates, annotations, or axis titles.
 *
 * Plotly parses a limited HTML subset (including `<a href="...">`) in SVG text
 * and interprets `%{...}` tokens inside `hovertemplate` / `texttemplate`.
 */
export function escapePlotlyText(raw: string | null | undefined): string {
  if (!raw) return ''
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/%\{/g, '&#37;{')
}
