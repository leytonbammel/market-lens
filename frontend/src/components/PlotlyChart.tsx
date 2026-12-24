// @ts-ignore react-plotly.js factory has no bundled TS declarations
import createPlotlyComponent from 'react-plotly.js/factory'
// @ts-ignore plotly.js-dist-min has no bundled TS declarations
import Plotly from 'plotly.js-dist-min'

const PlotlyChart = createPlotlyComponent(Plotly)

export default PlotlyChart
