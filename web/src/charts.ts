import Plotly from 'plotly.js-dist-min'
import type { Data, Layout } from 'plotly.js'
import type { QC, Sample, Result, Preview, Curve, MissingGroup } from './types.ts'
import { palette, sampleLabel, sampleColor } from './labels.ts'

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
  const names = samples.map(sampleLabel)
  const colors = samples.map((s) => sampleColor(samples, s))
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
  } else if (plot === 'Missingness') {
    const { rows, labels, runs, tree } = qc.heatmap
    if (!rows.length) {
      Plotly.purge(el)
      el.textContent = 'All features were measured in every run.'
      return
    }
    const x = runs.map((_, i) => i)
    const z = rows.map((row) => runs.map((id) => Number(row[id - 1])))
    data = [
      {
        type: 'heatmap',
        x,
        y: labels,
        z,
        customdata: z.map((row) => row.map((v, i) => names[runs[i] - 1] + (v ? ' · Missing' : ' · Observed'))),
        hovertemplate: '%{y}<br>%{customdata}<extra></extra>',
        zmin: 0,
        zmax: 1,
        showscale: false,
        zsmooth: false,
        colorscale: [
          [0, '#ffffff'],
          [1, '#000000']
        ]
      }
    ]
    style.xaxis = {
      tickmode: 'array',
      tickvals: x,
      ticktext: runs.map((id) => names[id - 1]),
      showgrid: false,
      zeroline: false,
      automargin: true,
      range: [-0.5, runs.length - 0.5]
    }
    style.yaxis = {
      type: 'category',
      domain: [0, 0.86],
      autorange: 'reversed',
      showticklabels: false,
      ticks: '',
      showgrid: false,
      title: { text: 'Features' }
    }
    style.shapes = runs.map((id, i) => ({
      type: 'rect',
      x0: i - 0.5,
      x1: i + 0.5,
      yref: 'paper',
      y0: 0.87,
      y1: 0.9,
      fillcolor: colors[id - 1],
      line: { width: 0 }
    }))
    if (tree) {
      style.yaxis2 = { domain: [0.91, 1], visible: false, rangemode: 'tozero' }
      data.push(columnTree(runs, tree))
    }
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

// hclust numbers leaves by negative sample index and internal nodes by merge order.
function columnTree(runs: number[], tree: NonNullable<QC['heatmap']['tree']>): Data {
  const nodes = new Map(runs.map((id, x) => [-id, { x, y: 0 }]))
  const x: number[] = []
  const y: number[] = []
  tree.merge.forEach(([left, right], index) => {
    const a = nodes.get(left)!
    const b = nodes.get(right)!
    const height = tree.height[index]
    x.push(a.x, a.x, b.x, b.x, NaN)
    y.push(a.y, height, height, b.y, NaN)
    nodes.set(index + 1, { x: (a.x + b.x) / 2, y: height })
  })
  return {
    type: 'scatter',
    mode: 'lines',
    x,
    y,
    yaxis: 'y2',
    line: { color: 'black', width: 1 },
    hoverinfo: 'skip',
    showlegend: false
  }
}

export function missingGroups(el: HTMLElement, groups: MissingGroup[], total: number) {
  // Use the same axes across group facets, as in the QC report.
  const lines = groups.flatMap((group) => group.density).filter((line) => line !== null)
  const xmin = lines.map((line) => line.x[0])
  const xmax = lines.map((line) => line.x.at(-1)!)
  const ymax = lines.map((line) => Math.max(...line.y))
  const densityAxes = lines.length
    ? {
        xaxis: { range: [Math.min(...xmin), Math.max(...xmax)] },
        yaxis: { range: [0, 1.05 * Math.max(...ymax)] }
      }
    : {}
  return Promise.all(
    Array.from(el.querySelectorAll<HTMLElement>('.group-plot'), (plot, i) =>
      missingGroup(plot, groups[Math.floor(i / 3)], i % 3, total, densityAxes)
    )
  )
}

function missingGroup(
  el: HTMLElement,
  summary: MissingGroup,
  panel: number,
  total: number,
  densityAxes: Partial<Layout>
) {
  const style = { ...layout, margin: { t: 28, l: 54, b: 50, r: 12 } }
  let data: Data[]
  if (panel === 2) {
    data = summary.density.flatMap((line, k): Data[] =>
      line
        ? [
            {
              type: 'scatter',
              mode: 'lines',
              x: line.x,
              y: line.y,
              name: k + ' missing',
              line: { color: palette[k % palette.length], width: 2 },
              fill: 'tozeroy',
              fillcolor: palette[k % palette.length] + '1a',
              hovertemplate: '%{x:.2f} · %{y:.3f}'
            }
          ]
        : []
    )
    style.xaxis = { ...axis('Log₁₀ mean intensity'), ...densityAxes.xaxis }
    style.yaxis = { ...axis('Density'), ...densityAxes.yaxis }
    style.legend = { orientation: 'h', y: 1.02, yanchor: 'bottom', font: { size: 10 } }
  } else {
    let sum = 0
    const y = summary.counts.map((n) => (panel ? (sum += n) : n))
    data = [
      {
        type: 'bar',
        x: y.map((_, k) => k),
        y,
        marker: { color: 'white', line: { color: 'black', width: 1 } },
        text: y.map((n) => n.toLocaleString('en-US')),
        textposition: 'outside',
        textangle: -45,
        hovertemplate: '%{x} missing · %{y:,} features<extra></extra>'
      }
    ]
    style.xaxis = { ...axis('Missing runs'), dtick: 1, zeroline: false }
    style.yaxis = { ...axis(panel ? 'Cumulative features' : 'Features'), range: [0, total * 1.25] }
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

function curves(lines: Curve[], samples: Sample[], names: string[]): Data[] {
  const colors = samples.map((s) => sampleColor(samples, s))
  return lines.flatMap((line, i): Data[] =>
    line
      ? [
          {
            type: 'scatter',
            mode: 'lines',
            x: line.x,
            y: line.y,
            name: names[i],
            showlegend: false,
            line: { width: 1.6, color: colors[i] },
            hovertemplate: names[i] + ' · ' + samples[i].group + '<br>%{x:.2f} · %{y:.3f}<extra></extra>'
          }
        ]
      : []
  )
}

export function diagnostic(
  el: HTMLElement,
  preview: Preview,
  samples: Sample[],
  names: string[],
  plot: string,
  impute: boolean,
  panel: number
) {
  const views = preview.views
  const style = { ...layout, margin: { t: 12, b: 55, l: 60, r: 14 } }
  let data: Data[]
  if (plot === 'Densities') {
    data = curves(panel ? preview.after : preview.before, samples, names)
    style.xaxis = axis(panel ? 'Transformed intensity' : 'Log₂ intensity')
    style.yaxis = axis('Density')
  } else if (plot === 'Variability') {
    const key = (['cv', 'log2', 'normalized'] as const)[panel]
    data = preview.spread.map((r, i) => ({
      type: 'violin',
      name: r.group,
      y: r[key],
      points: false,
      meanline: { visible: false },
      box: { visible: true },
      line: { color: i === preview.spread.length - 1 ? '#65798c' : palette[i % palette.length] },
      showlegend: false,
      spanmode: 'hard',
      hoverinfo: 'y+name'
    }))
    style.yaxis = axis(panel ? 'Standard deviation' : 'Coefficient of variation')
  } else if (plot === 'Mean vs SD') {
    const points = panel ? preview.meanAfter : preview.meanBefore
    const trend = panel ? preview.trendAfter : preview.trendBefore
    data = [
      {
        type: 'scatter',
        mode: 'markers',
        x: points.map((p) => p[0]),
        y: points.map((p) => p[1]),
        showlegend: false,
        hovertemplate: 'Mean %{x:.2f} · SD %{y:.3f}<extra></extra>',
        marker: { color: panel ? palette[1] : palette[0], size: 5, opacity: 0.35 }
      }
    ]
    if (trend) {
      data.push({
        type: 'scatter',
        mode: 'lines',
        x: trend.x,
        y: trend.y,
        showlegend: false,
        line: { color: '#bd4111', width: 3 },
        hovertemplate: 'LOESS · Mean %{x:.2f} · SD %{y:.3f}<extra></extra>'
      })
    }
    style.xaxis = axis('Mean intensity')
    style.yaxis = axis('Standard deviation')
  } else if (plot === 'Heatmap') {
    const z = impute ? views.imputed : views.observed
    data = [
      {
        type: 'heatmap',
        x: names,
        y: views.features,
        z,
        zmin: -2,
        zmax: 2,
        colorscale: [
          [0, '#2667a2'],
          [0.5, '#faf8f0'],
          [1, '#c4542f']
        ],
        colorbar: { thickness: 10, len: 0.8, title: { text: 'z' } },
        customdata: views.observed.map((row) =>
          row.map((v) => (v == null ? (impute ? 'Imputed' : 'Missing') : 'Measured'))
        ),
        hovertemplate: '%{x} · %{customdata}<br>%{y}<br>z = %{z:.2f}<extra></extra>'
      }
    ]
    style.plot_bgcolor = '#aab4bf'
    style.yaxis = { showticklabels: false, autorange: 'reversed', type: 'category', showgrid: false }
    style.margin.l = 8
  } else {
    const pca = impute ? views.filledPca : views.pca
    if (!pca) {
      Plotly.purge(el)
      el.textContent = 'PCA needs three samples and two complete, variable features.'
      return
    }
    el.textContent = ''
    data = [
      {
        type: 'scatter',
        mode: 'text+markers',
        x: pca.coords.map((r) => r[0]),
        y: pca.coords.map((r) => r[1]),
        text: names,
        textposition: 'top center',
        hovertext: samples.map((s) => s.name),
        marker: { color: samples.map((s) => sampleColor(samples, s)), size: 11 }
      }
    ]
    style.xaxis = axis('PC1 (' + pca.variance[0] + '%)')
    style.yaxis = axis('PC2 (' + pca.variance[1] + '%)')
  }
  return Plotly.newPlot(el, data, style, options)
}
