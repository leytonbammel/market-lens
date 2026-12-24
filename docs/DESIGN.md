# UI design spec (binding for Tasks 3 and 4)
Aesthetic: calm, dense "research terminal". Not neon, no gradients on data.
Theme via CSS custom properties on :root[data-theme=dark|light]; default follows prefers-color-scheme.
dark: page #0b0b0b, surface #191919, raised #222, text #efefef, muted #9c9c9c, grid #303030, axis #474747, border #2e2e2e, accent #338ced
light: page #f9f9f9, surface #fff, raised #f1f1f1, text #191919, muted #666, grid #e7e7e7, axis #c2c2c2, border #e2e2e2, accent #257de0
Series (fixed order) dark: #338ced #e76624 #00a888 #d28e05 #e24d8b ; light: #257de0 #f47230 #00b894 #f2a600 #ee7fac
Status: good #0aac23, warning #fbb315, critical #dc3c3d — always with a text label.
Correlation colour scale (diverging, neutral midpoint): -1 #eb6263, 0 #383838 (dark) / #efefef (light), +1 #338ced. Cell text colour must stay readable (white on saturated cells, theme text near zero).
Type: system sans; tickers and numbers in ui-monospace with font-variant-numeric: tabular-nums. Scale 12/13/14/18/24. Spacing 4/8/12/16/24. Radius 8 for cards, 6 for controls.
Charts: never dual y-axis. 2px lines, recessive hairline grid, legend when >=2 series, hover tooltips, titles in card headers (HTML) not inside Plotly. Charts read colours from the CSS variables and re-render on theme change.
Layout: sticky header (brand, search, date range with 1M/6M/1Y/2Y/5Y/Max quick buttons, window selector, theme toggle); chips row; main grid: heatmap card + pair column; below 1100px collapse to one column, page scrolls, usable at 390px wide. Every card has loading, empty and error (with Retry) states. Visible focus rings; all controls labelled.
