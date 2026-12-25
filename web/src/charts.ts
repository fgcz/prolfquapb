import Plotly from 'plotly.js-dist-min'
import type { Data, Layout } from 'plotly.js'
import type { QC, Sample, Result } from './types.ts'
import { groups } from './design.ts'

const palette = ['#1461a3', '#078677', '#d9791f', '#8448ba', '#b73965', '#62738b']
const layout: Partial<Layout> = {
  autosize: true,
  margin: { t: 22, l: 65, r: 25, b: 65 },
  font: { family: 'system-ui', size: 12, color: '#41566c' },
  xaxis: { gridcolor: '#e7edf2', automargin: true },
  yaxis: { gridcolor: '#e7edf2', automargin: true },
  legend: { orientation: 'h', y: 1.16 }
}
const options = { responsive: true, displaylogo: false }
const axis = (text: string) => ({ title: { text }, automargin: true, gridcolor: '#e7edf2' })

export function quality(el: HTMLElement, qc: QC, samples: Sample[], plot: string) {
  const labels = groups(samples)
  const names = samples.map((_, i) => 'Run ' + (i + 1))
  const colors = samples.map((s) => palette[labels.indexOf(s.group) % palette.length] ?? '#b9c8d5')
  const style = { ...layout }
  let data: Data[]
  if (plot === 'PCA') {
    const pca = qc.pca
    if (!pca) {
      Plotly.purge(el)
      el.textContent = 'PCA needs three samples and two features measured in every sample.'
      return
    }
    el.textContent = ''
    data = [
      {
        type: 'scatter',
        mode: 'text+markers',
        x: pca.coords.map((p) => p[0]),
        y: pca.coords.map((p) => p[1]),
        text: names,
        textposition: 'top center',
        marker: { color: colors, size: 12 },
        hovertext: samples.map((s) => s.name)
      }
    ]
    style.xaxis = axis('PC1 (' + pca.variance[0] + '%)')
    style.yaxis = axis('PC2 (' + pca.variance[1] + '%)')
  } else if (plot === 'Correlation') {
    data = [{ type: 'heatmap', x: names, y: names, z: qc.correlation, colorscale: 'Blues', hoverongaps: false }]
  } else if (plot === 'Intensity') {
    data = qc.quantiles.map((y, i) => ({
      type: 'box',
      name: names[i],
      y,
      boxpoints: false,
      marker: { color: colors[i] },
      showlegend: false
    }))
    style.yaxis = axis('Log₂ intensity')
  } else {
    data = [{ type: 'bar', x: names, y: qc.missing, marker: { color: colors } }]
    style.yaxis = axis('Missing measurements (%)')
  }
  return Plotly.newPlot(el, data, style, options)
}

export function volcano(el: HTMLElement, rows: Result[]) {
  const data: Data[] = ['Lower', 'Other', 'Higher'].map((name, index) => {
    const values = rows.filter((r) => (r.significant ? (r.estimate > 0 ? 2 : 0) : 1) === index && r.FDR != null)
    return {
      type: 'scattergl',
      name,
      mode: 'markers',
      x: values.map((r) => r.estimate),
      y: values.map((r) => -Math.log10(Math.max(r.FDR!, 1e-300))),
      text: values.map((r) => r.peptide_Id ?? r.protein_Id),
      marker: { color: ['#156ba8', '#a6b6c5', '#d75c35'][index], size: 5, opacity: 0.72 }
    }
  })
  return Plotly.newPlot(
    el,
    data,
    {
      ...layout,
      xaxis: axis('Log₂ fold change'),
      yaxis: axis('−log₁₀ FDR'),
      shapes: [-1, 1].map((x) => ({
        type: 'line',
        x0: x,
        x1: x,
        y0: 0,
        y1: 1,
        yref: 'paper',
        line: { color: '#8897a8', dash: 'dot', width: 1 }
      }))
    },
    options
  )
}
