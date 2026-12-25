import { LitElement, html, nothing, svg } from 'lit'
import { live } from 'lit/directives/live.js'
import './app.css'
import './attribution.ts'
import { sampleLabel, sampleColor } from './labels.ts'
import { api, base, get, prepareExample, readTable, uploadAPB, workspaces } from './api.ts'
import { contrasts, designTable, editableRows, groups, importTable, term } from './design.ts'
import { normalizations, type Normalization, type Preview, type PreviewJob } from './types.ts'
import type {
  Comparison,
  Contrast,
  Example,
  Job,
  Method,
  MissingGroup,
  QC,
  Result,
  Sample,
  Settings,
  Workspace
} from './types.ts'

const format = (n: number) => n.toLocaleString('en-US')
function exampleSize({ levels }: Example) {
  if (levels.protein) return format(levels.protein) + ' proteins'
  if (levels.peptide) return format(levels.peptide) + ' peptides'
  return format(levels.peptidoform_ion) + ' ions'
}
const value = (e: Event) => (e.target as HTMLInputElement).value
const links = ['Overview', 'Normalization', 'Differential expression']
const analyses = ['New analysis', 'Results', 'Compare']
const diagnostics = ['Densities', 'Heatmap', 'PCA', 'Variability', 'Mean vs SD']
const normalLabels: Record<Normalization, string> = {
  vsn: 'VSN',
  robscale: 'Robust scaling',
  robscale_lowcv: 'Robust scaling · low CV',
  log2: 'Log₂ only'
}
const plotNames = ['Missingness', 'Missingness by group', 'By run', 'Intensity', 'Correlation', 'PCA']
const logo = svg`<svg width="35" height="34" viewBox="0 0 35 34" aria-hidden="true">
  <g stroke="currentColor" stroke-width="3" stroke-linecap="round">
    <path d="M3 20v8m6-17v17m6-10v10m6-24v24m6-13v13m6-19v19"/>
  </g></svg>`
const arrow = svg`<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor"
  stroke-width="1.7"><path d="M3 10h14m-6-6 6 6-6 6"/></svg>`
const upload = svg`<svg width="46" height="46" viewBox="0 0 48 48" fill="none" stroke="currentColor"
  stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <path d="M5 37V11a2 2 0 0 1 2-2h12l5 6h16a3 3 0 0 1 3 3v19a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3Z"/>
  <path d="M24 34V21m-6 6 6-6 6 6"/></svg>`

class ProlfquaApp extends LitElement {
  private examples: Example[] = []
  private search = ''
  private methods: Method[] = []
  private ws?: Workspace
  private original: Sample[] = []
  private samples: Sample[] = []
  private qc?: QC
  private groupSummary?: { key: string; data: MissingGroup[] }
  private custom?: Contrast[]
  private name = 'analysis_1'
  private settings: Settings = {
    level: 'protein',
    values: 'peptide',
    normalization: 'vsn',
    method: { name: 'lm_impute' }
  }
  private busy = ''
  private fraction?: number
  private drawing?: number
  private error = ''
  private notice = ''
  private tab = 'Overview'
  private chart = plotNames[0]
  private diagnostic = diagnostics[0]
  private impute = false
  private previews = new Map<Normalization, Preview>()
  private preparing = ''
  private previewFailure?: { message: string; calibration: boolean; pending?: string }
  private generation = 0
  private selected = ''
  private result: Result[] = []
  private contrast = ''
  private comparison?: Comparison
  private pair: string[] = []
  private section: 'aligned' | 'conflicts' = 'conflicts'
  private table?: { destroy: () => void }
  private revision = 0
  private changed = false
  private poll?: number

  createRenderRoot() {
    return this
  }
  private get path() {
    return workspaces + '/' + this.ws!.id
  }
  private get active() {
    return this.ws?.jobs.find((j) => j.state === 'running' || j.state === 'queued')
  }
  private get complete() {
    return this.ws!.jobs.filter((j) => j.state === 'done')
  }
  private get planned() {
    return this.custom ?? contrasts(this.samples)
  }
  private get nested() {
    return this.methods.find((m) => m.name === this.settings.method.name)?.needs === 'nested'
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('hashchange', () => location.reload())
    void this.task(location.hash ? 'Opening workspace…' : 'Loading benchmarks…', async () => {
      ;[this.examples, this.methods] = await Promise.all([
        get<Example[]>('Load benchmarks', api + '/examples'),
        get<Method[]>('Load methods', api + '/methods')
      ])
      const id = location.hash.slice(1)
      if (id) await this.open(await get<Workspace>('Open workspace', workspaces + '/' + id))
    })
  }

  private async task(label: string, action: () => Promise<void>) {
    this.error = ''
    this.notice = ''
    this.busy = label
    this.requestUpdate()
    try {
      await action()
    } catch (err) {
      this.error = (err as Error).message
    } finally {
      this.busy = ''
      this.fraction = undefined
      this.requestUpdate()
    }
  }

  private async open(ws: Workspace) {
    const path = workspaces + '/' + ws.id
    const [original, samples, qc] = await Promise.all([
      get<Sample[]>('Read original samples', path + '/annotation/original'),
      get<Sample[]>('Read sample annotation', path + '/annotation'),
      get<QC>('Read sample quality', path + '/plots/qc')
    ])
    this.original = original
    const design = importTable(samples, original)
    this.samples = design.samples
    this.custom = design.custom.length ? design.custom : undefined
    this.ws = ws
    this.qc = qc
    this.groupSummary = undefined
    this.name = this.nextName()
    if (!ws.levels.peptide && !ws.levels.peptidoform_ion) this.settings.values = 'protein'
    document.title = ws.label + ' · prolfqua'
    if (this.active) this.watch()
    void this.draw()
  }
  private nextName() {
    let n = 1
    while (this.ws!.jobs.some((j) => j.name === 'analysis_' + n)) n++
    return 'analysis_' + n
  }
  private progress(label: string, loaded?: number, total?: number) {
    this.fraction = total && loaded !== undefined ? loaded / total : undefined
    this.busy = this.fraction === undefined ? label : label + ' · ' + Math.floor(this.fraction * 100) + '%'
    this.requestUpdate()
  }

  private async create(input: File | Example) {
    if (this.busy) return
    const label = input instanceof File ? 'Uploading APB…' : 'Opening ' + input.label + '…'
    await this.task(label, async () => {
      if (input instanceof File && input.size > 2_000_000_000) throw Error('Upload a ZIP up to 2 GB.')
      let ws: Workspace
      if (input instanceof File) {
        ws = await uploadAPB<Workspace>(input, (bytes, total) => {
          if (bytes === total) this.progress('Inspecting APB and calculating sample quality…')
          else this.progress(label, bytes, total)
        })
      } else {
        if (input.studio) {
          await prepareExample(input.id, (state) => {
            if (state.state === 'queued') this.progress('Waiting to prepare ' + input.label + '…')
            if (state.state === 'converting') this.progress('Converting MuData to APB Parquet · Step 1 of 2…')
            if (state.state === 'inspecting') this.progress('Calculating sample quality · Step 2 of 2…')
            this.fraction = state.state === 'inspecting' ? 0.5 : state.state === 'converting' ? 0 : undefined
          })
          this.progress(label)
        }
        ws = await get<Workspace>('Open benchmark', workspaces + '?example=' + input.id, 'POST')
      }
      this.progress('Loading samples and quality plots…')
      await this.open(ws)
      history.pushState(null, '', base + '#' + ws.id)
    })
    if (this.ws) {
      await this.updateComplete
      window.scrollTo(0, 0)
      this.querySelector<HTMLElement>('.workspace h1')?.focus({ preventScroll: true })
    }
  }
  private watch() {
    window.clearTimeout(this.poll)
    this.poll = window.setTimeout(async () => {
      try {
        const name = this.active?.name
        this.ws = await get<Workspace>('Read workspace', this.path)
        this.requestUpdate()
        if (this.active) this.watch()
        else if (name && this.tab === 'Results' && this.selected === name) await this.show(name)
      } catch (err) {
        this.error = (err as Error).message
        this.requestUpdate()
      }
    }, 1400)
  }
  private async navigate(tab: string) {
    this.table?.destroy()
    this.table = undefined
    this.tab = tab
    this.revision++
    const nav = this.querySelector('nav')
    if (nav && nav.getBoundingClientRect().top < 0) nav.scrollIntoView()
    this.notice = ''
    this.error = ''
    this.requestUpdate()
    if (tab === 'Normalization') {
      if (this.previewFailure) await this.draw()
      else await this.prepare()
    } else if (tab === 'Results') {
      await this.show(this.selected || this.active?.name || this.complete.at(-1)?.name || '')
    } else if (tab === 'Overview') {
      await this.draw()
    } else if (tab === 'Compare') {
      if (!this.pair.length) this.pair = this.complete.slice(0, 2).map((j) => j.name)
      await this.draw()
    }
  }
  private async draw() {
    const rev = ++this.revision
    const timer = window.setTimeout(() => {
      if (rev !== this.revision) return
      this.drawing = rev
      this.requestUpdate()
    }, 250)
    try {
      await this.drawPlots(rev)
    } finally {
      window.clearTimeout(timer)
      if (this.drawing === rev) {
        this.drawing = undefined
        this.requestUpdate()
      }
    }
  }
  private async drawPlots(rev: number) {
    this.requestUpdate()
    await this.updateComplete
    this.table?.destroy()
    this.table = undefined
    const chart = this.querySelector<HTMLElement>('#chart')
    const grid = this.querySelector<HTMLElement>('#grid')
    const plots = this.querySelectorAll<HTMLElement>('.diagnostic-plot')
    if (plots.length && this.preview) {
      const charts = await import('./charts.ts')
      if (this.revision !== rev) return
      const labels = this.includedLabels
      await Promise.all(
        Array.from(plots, (el, i) =>
          charts.diagnostic(el, this.preview!, this.samples, labels, this.diagnostic, this.impute, i)
        )
      )
    }
    const groups = this.querySelector<HTMLElement>('.group-plots')
    if (groups) {
      const status = this.querySelector<HTMLElement>('.group-status')!
      const { indices } = this.overviewGroups()
      const key = indices.join(',')
      if (key !== this.groupSummary?.key) {
        groups.hidden = true
        status.textContent = 'Calculating missingness by group…'
        try {
          const data = await get<MissingGroup[]>(
            'Read group missingness',
            this.path + '/plots/missingness',
            'POST',
            indices
          )
          if (this.revision !== rev) return
          this.groupSummary = { key, data }
        } catch (error) {
          if (this.revision === rev) status.textContent = (error as Error).message
          return
        }
      }
      const charts = await import('./charts.ts')
      if (this.revision !== rev) return
      status.textContent = ''
      groups.hidden = false
      await charts.missingGroups(groups, this.groupSummary.data, this.qc!.features)
    }
    if (chart) {
      const charts = await import('./charts.ts')
      if (this.revision !== rev) return
      if (this.tab === 'Overview') {
        await charts.quality(chart, this.qc!, this.overviewSamples, this.chart)
      } else
        await charts.volcano(
          chart,
          this.result.filter((r) => r.contrast === this.contrast)
        )
    }
    if (grid) {
      const { table } = await import('./table.ts')
      if (this.revision !== rev) return
      const rows =
        this.tab === 'Results'
          ? this.result.filter((r) => r.contrast === this.contrast)
          : this.comparison![this.section]
      this.table = table(grid, rows)
    }
  }
  private async show(name: string) {
    this.selected = name
    this.result = []
    this.requestUpdate()
    if (this.complete.some((j) => j.name === name)) {
      await this.task('Reading contrasts…', async () => {
        const rows = await readTable(this.path + '/dea/' + name + '/contrasts')
        if (this.tab !== 'Results' || name !== this.selected) return
        this.result = rows
        this.contrast = rows[0].contrast
        await this.draw()
      })
    }
  }

  private save() {
    return this.task('Saving…', async () => {
      await get('Save annotation', this.path + '/annotation', 'PUT', editableRows(this.samples, this.custom))
      this.changed = false
      this.notice = 'Sample annotation saved.'
    })
  }
  private run() {
    void this.task('Submitting…', async () => {
      const request = { samples: this.samples, contrasts: this.planned, settings: this.settings }
      const job = await get<Job>('Run analysis', this.path + '/dea/' + encodeURIComponent(this.name), 'PUT', request)
      this.ws!.jobs.push(job)
      this.selected = job.name
      this.name = this.nextName()
      this.watch()
      await get('Save annotation', this.path + '/annotation', 'PUT', editableRows(this.samples, this.custom))
      this.changed = false
      await this.navigate('Results')
    })
  }
  private compare() {
    void this.task('Comparing analyses…', async () => {
      this.comparison = await get<Comparison>('Compare analyses', this.path + '/comparison?dea=' + this.pair.join(','))
      await this.draw()
    })
  }
  private resetPreview() {
    this.previews.clear()
    this.previewFailure = undefined
    this.generation++
  }
  private edit() {
    if (this.tab === 'Overview') {
      this.resetPreview()
      void this.draw()
    }
    this.changed = true
    this.requestUpdate()
  }
  private exportFile(event: MouseEvent) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (this.busy) return
    const link = event.currentTarget as HTMLAnchorElement
    const url = new URL(link.href)
    url.searchParams.set('prepare', '1')
    const path = this.path
    void this.task('Preparing ' + link.textContent!.trim().replace(/^Download /, '') + ' download…', async () => {
      const { id } = await get<{ id: string }>('Prepare download', url.href)
      const download = document.createElement('a')
      download.href = path + '/downloads/' + id
      download.click()
    })
  }
  private downloadDesign() {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(
      new Blob([designTable(this.samples, this.planned)], { type: 'text/tab-separated-values' })
    )
    link.download = 'annotation.tsv'
    link.click()
    URL.revokeObjectURL(link.href)
  }
  private importDesign(file: File) {
    void this.task('Reading annotation…', async () => {
      const rows = await get<Sample[]>(
        'Import annotation',
        this.path + '/annotation/' + file.name.split('.').pop()!.toLowerCase(),
        'POST',
        file
      )
      const { samples, custom } = importTable(rows, this.original)
      this.samples = samples
      this.custom = custom.length ? custom : undefined
      this.edit()
    })
  }
  private removeAnalysis(name: string) {
    if (!confirm('Permanently remove ' + name + ' and its result tables?')) return
    void this.task('Removing analysis…', async () => {
      await get('Delete analysis', this.path + '/dea/' + name, 'DELETE')
      this.ws = await get<Workspace>('Read workspace', this.path)
      this.comparison = undefined
      this.pair = []
      this.selected = ''
      this.name = this.nextName()
      await this.navigate('Results')
    })
  }
  private newAnalysis(name: string) {
    void this.task('Loading design…', async () => {
      const input = await get<{ samples: Sample[]; contrasts: Contrast[]; settings: Settings }>(
        'Read analysis design',
        this.path + '/dea/' + name + '/request'
      )
      this.samples = input.samples
      this.custom = input.contrasts
      this.settings = input.settings
      this.resetPreview()
      this.edit()
      await this.navigate('Overview')
    })
  }

  private home() {
    const terms = this.search.trim().toLowerCase().split(/\s+/)
    const filtered = this.examples.filter((ex) => {
      const text = [ex.label, ex.software, ex.id, ex.studio ? 'ProteoBench' : ex.source].join(' ').toLowerCase()
      return terms.every((term) => text.includes(term))
    })
    const select = (files: FileList | null) => {
      if (files?.length) this.create(files[0])
    }
    return html`<main class="home">
      <div class="intro">
        <h1>Differential expression analysis</h1>
        <p>Start with an APB result. Review samples, fit models and compare protein or peptide changes.</p>
      </div>
      <div class="start">
        <section class="panel upload">
          <h2>Upload your data</h2>
          <div
            class="drop"
            @dragover=${(e: DragEvent) => {
              e.preventDefault()
              ;(e.currentTarget as HTMLElement).classList.add('over')
            }}
            @dragleave=${(e: Event) => (e.currentTarget as HTMLElement).classList.remove('over')}
            @drop=${(e: DragEvent) => {
              e.preventDefault()
              ;(e.currentTarget as HTMLElement).classList.remove('over')
              select(e.dataTransfer?.files ?? null)
            }}
          >
            ${upload}
            <strong>Drop an APB ZIP here</strong>
            <span>One Parquet result, up to 2 GB</span>
            <input
              id="file"
              type="file"
              accept=".zip"
              hidden
              @change=${(e: Event) => {
                const el = e.target as HTMLInputElement
                select(el.files)
                el.value = ''
              }}
            />
            <button
              class="primary"
              ?disabled=${!!this.busy}
              @click=${() => this.querySelector<HTMLInputElement>('#file')!.click()}
            >
              Choose ZIP file
            </button>
          </div>
          <p class="muted">
            Starting from vendor files?
            <a href="https://apps-dev.bfabric.org/apb-export/" target="_blank" rel="noopener"
              >Convert with APB Export ↗</a
            >
          </p>
        </section>
        <section class="panel examples">
          <h2>Try benchmark data</h2>
          <p class="muted">
            Choose from ${this.examples.length} datasets. Each opens a private copy with sample groups assigned.
          </p>
          <input
            type="search"
            class="example-search"
            aria-label="Filter benchmarks"
            placeholder="Instrument, software or submission ID"
            @input=${(e: Event) => {
              this.search = value(e)
              this.querySelector('.catalog')?.scrollTo(0, 0)
              this.requestUpdate()
            }}
          />
          <div class="catalog">
            ${!filtered.length && this.search ? html`<p>No matching datasets.</p>` : nothing}
            ${filtered.map(
              (ex) =>
                html`<article>
                  <button
                    class="example"
                    aria-label=${ex.label}
                    ?disabled=${!!this.busy}
                    @click=${() => this.create(ex)}
                  >
                    <span class="dataset"
                      ><strong>${ex.label.split(' · ' + ex.software).join('')}</strong
                      ><span class="tag">${ex.software}</span></span
                    >
                    <span class="metric"
                      >${ex.runs} runs · ${ex.groups ? ex.groups + ' groups · ' : ''}${exampleSize(ex)}</span
                    >
                    <span class="go">${arrow}</span>
                  </button>
                  <a href=${ex.source} target="_blank" rel="noopener"
                    >${ex.source.startsWith('https://zenodo.org/') ? 'Zenodo ' + ex.source.split('/').at(-1) : ex.studio ? 'ProteoBench · APB Studio report' : 'Benchmark source'}
                    ↗</a
                  >
                </article>`
            )}
          </div>
        </section>
      </div>
      <div class="privacy">
        <strong>Workspace access</strong
        ><span
          >Anyone with the link can view, edit and delete the data. Workspaces expire after 30 days of inactivity.</span
        >
      </div>
    </main>`
  }

  private editor() {
    const columns = [...new Set(this.samples.flatMap((r) => Object.keys(r)))].filter(
      (k) => !['file', 'CONTROL'].includes(k)
    )
    const qc = this.qc!
    const measures = Object.keys(qc.counts[0])
    return html`<section class="panel">
      <div class="line">
        <h2>Sample annotation</h2>
        <span class="muted">${this.samples.length} of ${this.original.length} included</span>
      </div>
      <div class="toolbar">
        <button @click=${this.downloadDesign}>Download TSV</button>
        <input
          id="import"
          type="file"
          hidden
          accept=".tsv,.csv,.xlsx"
          @change=${(e: Event) => {
            const input = e.target as HTMLInputElement
            if (input.files?.[0]) this.importDesign(input.files[0])
            input.value = ''
          }}
        />
        <button @click=${() => this.querySelector<HTMLInputElement>('#import')!.click()}>Import table</button>
        <button
          @click=${() => {
            this.samples = structuredClone(this.original)
            this.custom = undefined
            this.edit()
          }}
        >
          Reset
        </button>
        <button ?disabled=${!this.changed || !this.samples.length} @click=${this.save}>Save annotation</button>
      </div>
      <div class="scroll">
        <table class="samples">
          <thead>
            <tr>
              <th>Use</th>
              <th>Run / file</th>
              ${columns.map((k) => html`<th>${k}</th>`)} ${measures.map((k) => html`<th class="numeric">${k}s</th>`)}
              <th class="numeric">Missing</th>
            </tr>
          </thead>
          <tbody>
            ${this.original.map((original, i) => {
              const row = this.samples.find((s) => s.file === original.file)
              return html`<tr class=${row ? '' : 'excluded'}>
                <td>
                  <input
                    type="checkbox"
                    aria-label=${'Include run ' + (i + 1)}
                    .checked=${live(!!row)}
                    @change=${() => {
                      this.samples = row ? this.samples.filter((s) => s !== row) : [...this.samples, { ...original }]
                      this.edit()
                    }}
                  />
                </td>
                <td>
                  <div class="run" title=${original.file}>
                    <b>${i + 1}</b> ${
                      original.file.length > 26
                        ? original.file.slice(0, 8) + '…' + original.file.slice(-12)
                        : original.file
                    }
                  </div>
                </td>
                ${columns.map(
                  (k) =>
                    html`<td>
                      <input
                        type="text"
                        aria-label=${k + ' ' + (i + 1)}
                        class=${k === 'name' ? 'name' : ''}
                        ?disabled=${!row}
                        .value=${live((row ?? original)[k] ?? '')}
                        title=${(row ?? original)[k] ?? ''}
                        @input=${(e: Event) => {
                          row![k] = value(e)
                          this.edit()
                        }}
                      />
                    </td>`
                )}
                ${measures.map((k) => html`<td class="numeric">${format(qc.counts[i][k])}</td>`)}
                <td class="numeric">${qc.missing[i]}%</td>
              </tr>`
            })}
          </tbody>
        </table>
      </div>
      <p class="muted">
        Counts show distinct features detected in each run. Missing values refer to ${qc.level.replaceAll('_', ' ')}
        intensities.
      </p>
    </section>`
  }

  private contrastsEditor() {
    const labels = groups(this.samples)
    const terms = [...labels.map(term), ...this.planned.map((c) => c.name).filter(Boolean)]
    return html`<section class="panel">
      <div class="line">
        <h2>Control groups</h2>
        ${labels.map(
          (g) =>
            html`<label class="chip"
              ><input
                type="checkbox"
                .checked=${live(this.samples.some((s) => s.group === g && s.CONTROL === 'C'))}
                @change=${(e: Event) => {
                  for (const row of this.samples)
                    if (row.group === g) row.CONTROL = (e.target as HTMLInputElement).checked ? 'C' : 'T'
                  this.custom = undefined
                  this.edit()
                }}
              />${g}</label
            >`
        )}
      </div>
      ${labels.length < 2 ? html`<p class="warning">Assign at least two groups in Overview.</p>` : nothing}
      <div class="line space">
        <h3>Contrasts</h3>
        <button
          @click=${() => {
            this.custom = [...this.planned, { name: '', expression: '' }]
            this.edit()
          }}
        >
          + Add contrast
        </button>
        ${
          this.custom
            ? html`<button
                @click=${() => {
                  this.custom = undefined
                  this.edit()
                }}
              >
                From controls
              </button>`
            : nothing
        }
      </div>
      <details class="builder">
        <summary>Build a difference from groups or contrasts</summary>
        <div class="line">
          ${[0, 1].map(
            (i) =>
              html`<label
                >${i ? 'minus' : 'Compare'}
                <select id=${'term' + i}>
                  ${terms.map((v, j) => html`<option .selected=${i === j}>${v}</option>`)}
                </select></label
              >`
          )}
          <button
            @click=${() => {
              const [left, right] = [0, 1].map((i) => this.querySelector<HTMLSelectElement>('#term' + i)!.value)
              if (left === right) return
              this.custom = [...this.planned, { name: left + '_vs_' + right, expression: left + ' - ' + right }]
              this.edit()
            }}
          >
            Add difference
          </button>
        </div>
      </details>
      ${this.planned.map(
        (c, i) =>
          html`<div class="contrast">
            ${(['name', 'expression'] as const).map(
              (k) =>
                html`<input
                  aria-label=${'Contrast ' + k + ' ' + (i + 1)}
                  placeholder=${k}
                  .value=${live(c[k])}
                  @input=${(e: Event) => {
                    this.custom ??= contrasts(this.samples)
                    this.custom[i][k] = value(e)
                    this.edit()
                  }}
                />`
            )}
            <button
              aria-label="Remove contrast"
              @click=${() => {
                this.custom = this.planned.filter((_, n) => n !== i)
                this.edit()
              }}
            >
              ×
            </button>
          </div>`
      )}
    </section>`
  }

  private inputSelector() {
    const s = this.settings
    const features = this.ws!.levels
    const protein = this.ws!.inference ? 'Prozor groups' : 'Proteins'
    const input = this.nested
      ? 'nested'
      : s.level === 'peptide'
        ? 'peptide'
        : s.values === 'protein'
          ? 'software'
          : 'aggregate'
    return html`<label
      >Report and input<select
        aria-label="Report and input"
        ?disabled=${!!this.preparing}
        @change=${(e: Event) => {
          const v = value(e)
          const prev = s.values
          s.values = v === 'software' ? 'protein' : 'peptide'
          s.level = v === 'peptide' ? 'peptide' : 'protein'
          if ((v === 'nested') !== this.nested) s.method = { name: v === 'nested' ? 'ropeca_nested' : 'lm_impute' }
          if (prev !== s.values) this.resetPreview()
          this.requestUpdate()
          if (this.tab === 'Normalization') void this.prepare()
        }}
      >
        ${
          features.peptide || features.peptidoform_ion
            ? html` <option value="aggregate" .selected=${input === 'aggregate'}>${protein} · median polish</option>
                <option value="nested" .selected=${input === 'nested'}>${protein} · nested model</option>
                <option value="peptide" .selected=${input === 'peptide'}>Peptides</option>`
            : nothing
        }
        ${features.protein ? html`<option value="software" .selected=${input === 'software'}>Proteins · software values</option>` : nothing}
      </select></label
    >`
  }

  private config() {
    const s = this.settings
    const models = this.methods.filter((m) => (m.needs === 'nested') === this.nested)
    const fields = models.find((m) => m.name === s.method.name)?.schema.properties ?? {}
    const valid =
      this.groupReady &&
      this.planned.length > 0 &&
      this.planned.every((c) => c.name && c.expression) &&
      /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}$/.test(this.name) &&
      !this.ws!.jobs.some((j) => j.name === this.name)
    return html`<aside class="panel config">
      <h2>New analysis</h2>
      <label
        >Analysis name<input
          .value=${live(this.name)}
          @input=${(e: Event) => {
            this.name = value(e)
            this.requestUpdate()
          }}
      /></label>
      ${this.inputSelector()}
      <div class="line chosen">
        <span>Normalization <strong>${normalLabels[s.normalization]}</strong></span>
        <button @click=${() => this.navigate('Normalization')}>Change</button>
      </div>
      <label
        >Method<select
          @change=${(e: Event) => {
            s.method = { name: value(e) }
            this.requestUpdate()
          }}
        >
          ${models.map((m) => html`<option .selected=${m.name === s.method.name}>${m.name}</option>`)}
        </select></label
      >
      <details>
        <summary>Method settings</summary>
        ${Object.entries(fields)
          .filter(([k, p]) => k !== 'name' && p.type !== 'object')
          .map(([k, p]) => {
            const choices = p.enum ?? (p.type === 'boolean' ? ['true', 'false'] : null)
            return html`<label
              >${k}${
                choices
                  ? html`<select
                      @change=${(e: Event) => {
                        const v = value(e)
                        s.method[k] = p.type === 'boolean' ? v === 'true' : v
                      }}
                    >
                      ${choices.map((v) => html`<option .selected=${v === String(s.method[k] ?? p.default)}>${v}</option>`)}
                    </select>`
                  : html`<input
                      .value=${live(String(s.method[k] ?? ''))}
                      placeholder=${String(p.default ?? 'Default')}
                      type=${k === 'weights' ? 'text' : 'number'}
                      @input=${(e: Event) => {
                        if (!value(e)) delete s.method[k]
                        else s.method[k] = k === 'weights' ? value(e) : Number(value(e))
                      }}
                    />`
              }</label
            >`
          })}
      </details>
      <p class="muted">FDR below 0.1 and absolute log₂ fold change above 1.</p>
      ${!valid ? html`<p class="warning">Use a new name, assign all groups and include at least one contrast.</p>` : nothing}
      <button
        class="primary"
        ?disabled=${!valid || !!this.busy || !!this.active || !!this.preparing}
        @click=${this.run}
      >
        ${this.active ? 'Analysis in progress' : 'Run analysis'} ${arrow}
      </button>
    </aside>`
  }
  private results() {
    const job = this.ws!.jobs.find((j) => j.name === this.selected)
    const path = this.path + '/dea/' + this.selected
    const current = this.result.filter((r) => r.contrast === this.contrast)
    return html`<section class="panel">
      <div class="line">
        <h2>Analyses</h2>
        ${this.ws!.jobs.map(
          (j) =>
            html`<button class=${j === job ? 'marked' : ''} @click=${() => this.show(j.name)}>
              ${j.name} · ${j.state}
            </button>`
        )}
      </div>
      ${
        !job
          ? html`<p>Run a new analysis to see its results here.</p>`
          : html`
              <div class="line space">
                <strong>${job.settings.level} · ${job.settings.normalization} · ${job.settings.method.name}</strong>
                <button @click=${() => this.newAnalysis(job.name)}>Reuse design</button>
                <button
                  class="danger"
                  ?disabled=${!!this.active || !!this.busy}
                  @click=${() => this.removeAnalysis(job.name)}
                >
                  Delete analysis
                </button>
              </div>
              ${job.state === 'failed' ? html`<p class="error">${job.error}</p>` : nothing}
              ${job.state === 'running' || job.state === 'queued' ? html`<p class="pending">Analysis ${job.state}. Results will appear here.</p>` : nothing}
              ${
                this.result.length
                  ? html`
                      <div class="line space">
                        <select
                          aria-label="Contrast"
                          @change=${(e: Event) => {
                            this.contrast = value(e)
                            void this.draw()
                          }}
                        >
                          ${[...new Set(this.result.map((r) => r.contrast))].map((c) => html`<option .selected=${c === this.contrast}>${c}</option>`)}
                        </select>
                        <b>${format(current.filter((r) => r.significant).length)} significant</b> of
                        ${format(current.length)}
                      </div>
                      <div class="toolbar">
                        ${['xlsx', 'h5ad', 'annotation.tsv', 'settings.yaml', 'record.json'].map(
                          (ext, i) =>
                            html`<a class="button" href=${path + '/' + ext} @click=${i < 2 ? this.exportFile : nothing}
                              >${['Excel', 'exploreDE H5AD', 'Annotation', 'Settings', 'Analysis record'][i]}</a
                            >`
                        )}
                      </div>
                      <div id="chart"></div>
                      <div id="grid"></div>
                    `
                  : nothing
              }
            `
      }
    </section>`
  }

  private compareView() {
    return html`<section class="panel">
      <h2>Compare analyses</h2>
      <p>Choose two or more analyses at the same level. Significance here uses FDR below 0.1 alone.</p>
      <div class="line">
        ${this.complete.map(
          (j) =>
            html`<label class="chip">
              <input
                type="checkbox"
                .checked=${this.pair.includes(j.name)}
                @change=${() => {
                  this.pair = this.pair.includes(j.name)
                    ? this.pair.filter((n) => n !== j.name)
                    : [...this.pair, j.name]
                  this.comparison = undefined
                  this.requestUpdate()
                }}
              />${j.name} · ${j.settings.level}</label
            >`
        )}
        <button class="primary" ?disabled=${this.pair.length < 2 || !!this.busy} @click=${this.compare}>Compare</button>
      </div>
      ${
        this.comparison
          ? html` <div class="line space">
                <h3>Coverage</h3>
                ${this.comparison.coverage.map((row) => html`<span class="chip">${row.estimated_by} <b>${format(row.pairs)}</b></span>`)}
                <a @click=${this.exportFile} href=${this.path + '/comparison/xlsx?dea=' + this.pair.join(',')}
                  >Download Excel</a
                >
              </div>
              <div class="toolbar">
                ${(['conflicts', 'aligned'] as const).map(
                  (k) =>
                    html` <button
                      class=${this.section === k ? 'marked' : ''}
                      @click=${() => {
                        this.section = k
                        void this.draw()
                      }}
                    >
                      ${k === 'conflicts' ? 'Conflict flags' : 'Aligned results'}
                    </button>`
                )}
              </div>
              <div id="grid"></div>`
          : nothing
      }
    </section>`
  }

  private get includedLabels() {
    return this.samples.map((s) =>
      sampleLabel(
        s,
        this.original.findIndex((r) => r.file === s.file)
      )
    )
  }

  private get preview() {
    return this.previews.get(this.settings.normalization)
  }

  private get groupReady() {
    return groups(this.samples).length >= 2 && this.samples.every((r) => r.group.trim())
  }

  private async prepare(calibration = false, pending?: string) {
    if (this.preparing || !this.groupReady || this.active) return
    this.previewFailure = undefined
    if (this.preview && (!calibration || this.preview.check?.null)) {
      await this.draw()
      return
    }
    const { values, normalization } = this.settings
    const version = this.generation
    const path = this.path + '/plots/normalization'
    const action = calibration ? 'null-split check' : 'normalization'
    this.preparing = calibration ? 'Testing within-group splits…' : 'Preparing ' + normalLabels[normalization] + '…'
    this.requestUpdate()
    try {
      const poll = (id: string) => get<PreviewJob>('Read ' + action, path + '/' + id)
      let job = pending
        ? await poll(pending)
        : await get<PreviewJob>('Start ' + action, path, 'POST', {
            samples: this.samples,
            values,
            normalization,
            calibration
          })
      while (job.state === 'queued' || job.state === 'running') {
        pending = job.name
        await new Promise((resolve) => setTimeout(resolve, 600))
        job = await poll(pending)
      }
      pending = undefined
      if (job.state === 'failed') throw Error(job.error)
      if (version === this.generation) this.previews.set(normalization, job.preview!)
    } catch (error) {
      if (version === this.generation) {
        this.previewFailure = { message: (error as Error).message, calibration, pending }
      }
    } finally {
      this.preparing = ''
      this.requestUpdate()
    }
    if (this.tab === 'Normalization') {
      if (version !== this.generation) await this.prepare()
      else if (this.previewFailure) {
        await this.updateComplete
        this.querySelector('.preview-error')?.scrollIntoView({ block: 'nearest' })
      } else await this.draw()
    }
  }

  private previewAlert() {
    const failure = this.previewFailure!
    const label =
      (failure.pending ? 'Resume ' : 'Retry ') + (failure.calibration ? 'null-split check' : 'normalization')
    return html`<div class="line status error preview-error">
      <span role="alert">${failure.message}</span>
      <button ?disabled=${!!this.active} @click=${() => this.prepare(failure.calibration, failure.pending)}>
        ${label}
      </button>
    </div>`
  }

  private diagnosticsPanel(preview: Preview) {
    const plot = this.diagnostic
    const views = preview.views
    const labels = this.includedLabels
    const headings =
      plot === 'Variability'
        ? ['Raw CV', 'Log₂ SD', 'Normalized SD']
        : ['Densities', 'Mean vs SD'].includes(plot)
          ? ['Before · log₂', 'After · ' + normalLabels[this.settings.normalization]]
          : [plot]
    const pca = this.impute ? views.filledPca : views.pca
    return html`<section class="panel">
      <div class="toolbar plots">
        ${diagnostics.map(
          (name) =>
            html`<button
              class=${name === plot ? 'marked' : ''}
              @click=${() => {
                this.diagnostic = name
                void this.draw()
              }}
            >
              ${name}
            </button>`
        )}
      </div>
      ${
        plot === 'Heatmap' || plot === 'PCA'
          ? html` <label class="fill"
                ><input
                  type="checkbox"
                  .checked=${live(this.impute)}
                  @change=${(e: Event) => {
                    this.impute = (e.target as HTMLInputElement).checked
                    void this.draw()
                  }}
                />
                Sample-based imputation</label
              >
              <p class="muted">
                Fill missing values with each sample’s first percentile for these two plots only.
                ${
                  plot === 'Heatmap'
                    ? 'Rows are the ' +
                      views.features.length +
                      ' most variable observed features, scaled by row. Gray cells are missing.'
                    : pca
                      ? 'PCA uses ' + format(pca.features) + ' complete features.'
                      : ''
                }
              </p>`
          : nothing
      }
      ${
        plot === 'Mean vs SD'
          ? html`<p class="muted">
              Up to 2,000 features. Orange lines show LOESS fits to the displayed points when there are at least six
              distinct means. A flatter trend indicates more stable variance.
            </p>`
          : nothing
      }
      ${
        plot === 'Variability'
          ? html`<p class="muted">
              Compare the spread within groups with all samples. Violins use 201 quantiles per group. The table shows
              medians.
            </p>`
          : nothing
      }
      <div class="plots-grid">
        ${headings.map(
          (h) =>
            html`<div>
              <h3>${h}</h3>
              <div class="diagnostic-plot"></div>
            </div>`
        )}
      </div>
      ${
        plot === 'Variability'
          ? html`<div class="scroll">
              <table class="stats">
                <thead>
                  <tr>
                    <th>Group</th>
                    <th>Raw CV</th>
                    <th>Log₂ SD</th>
                    <th>Normalized SD</th>
                  </tr>
                </thead>
                <tbody>
                  ${preview.spread.map(
                    (g) =>
                      html`<tr>
                        <th>${g.group}</th>
                        ${[g.cv, g.log2, g.normalized].map((a) => html`<td>${a[100]?.toFixed(3) ?? '—'}</td>`)}
                      </tr>`
                  )}
                </tbody>
              </table>
            </div>`
          : nothing
      }
      ${
        plot === 'Mean vs SD' || plot === 'Variability'
          ? nothing
          : html`<div class="line sample-legend">
              ${this.samples.map(
                (s, i) =>
                  html`<span class="chip" title=${s.name}>
                    <i style=${'background:' + sampleColor(this.samples, s)}></i>
                    ${labels[i]} ·
                    ${s.group}${
                      plot === 'Heatmap' || plot === 'PCA'
                        ? ' · ' + format(views.missing[i]) + (this.impute ? ' filled' : ' missing')
                        : ''
                    }
                  </span>`
              )}
            </div>`
      }
    </section>`
  }

  private comparisonChecks() {
    const canSplit = groups(this.samples).every((g) => this.samples.filter((s) => s.group === g).length >= 2)
    const percent = (v: number) => (v * 100).toFixed(1) + '%'
    return html`<section class="panel">
      <div class="line">
        <h2>Normalization checks</h2>
        ${
          this.previewFailure?.calibration
            ? nothing
            : html`<button
                ?disabled=${!!this.preparing || !canSplit || !!this.active || !!this.preview?.check?.null}
                @click=${() => this.prepare(true)}
              >
                ${this.preparing ? 'Checking…' : 'Run null-split check'}
              </button>`
        }
      </div>
      ${this.previewFailure?.calibration ? this.previewAlert() : nothing}
      <p class="muted">
        Choose another normalization above to compare it on the same input. Group variance uses up to 1,000 randomly
        selected features before aggregation. Check replicate variability as well as the group share.
      </p>
      <div class="scroll checks">
        <table class="stats">
          <thead>
            <tr>
              <th>Normalization</th>
              <th>Features used</th>
              <th>Group variance explained</th>
              <th>Splits</th>
              <th>Median share p &lt; 0.05</th>
              <th>Max FDR hits</th>
              <th>Median KS</th>
            </tr>
          </thead>
          <tbody>
            ${Array.from(this.previews, ([key, item]) => {
              const c = item.check
              const n = c?.null
              return html`<tr class=${this.settings.normalization === key ? 'highlight' : ''}>
                <th>${normalLabels[key]}</th>
                <td data-label="Features used">${c ? format(c.used) + ' / ' + format(c.sampled) : '—'}</td>
                <td data-label="Group variance explained">${c && c.eta != null ? percent(c.eta) : '—'}</td>
                <td data-label="Splits">${n?.splits ?? '—'}</td>
                <td data-label="Median share p < 0.05">${n ? percent(n.p05) : '—'}</td>
                <td data-label="Maximum FDR hits">${n?.fdr ?? '—'}</td>
                <td data-label="Median KS">${n ? n.ks.toFixed(3) : '—'}</td>
              </tr>`
            })}
          </tbody>
        </table>
      </div>
      <p class="muted">
        ${
          canSplit
            ? 'Limma tests up to 10 random splits within groups. Expect about 5% of p-values below 0.05, few FDR hits below 0.05 and a small KS distance from uniform.'
            : 'Null splits need at least two runs in every group.'
        }
      </p>
    </section>`
  }

  private normalization() {
    const s = this.settings
    const selected = this.preview
    return html`<div class="panels">
      <section class="panel">
        <div class="line">
          <h2>Normalization</h2>
          <span class="muted"
            >${this.samples.length} included runs
            ${selected ? ' · ' + format(selected.features) + ' ' + s.values + 's after filtering' : ''}</span
          >
        </div>
        <div class="norm-controls">
          ${this.inputSelector()}
          <label
            >Normalization<select
              aria-label="Normalization"
              ?disabled=${!!this.preparing}
              @change=${(e: Event) => {
                s.normalization = value(e) as Normalization
                this.requestUpdate()
                void this.prepare()
              }}
            >
              ${normalizations.map(
                (key) =>
                  html`<option value=${key} .selected=${key === s.normalization}>
                    ${normalLabels[key]}${key.startsWith('robscale') ? ' · ' + key : ''}
                  </option>`
              )}
            </select></label
          >
          <button class="primary" @click=${() => this.navigate('New analysis')}>
            Differential expression ${arrow}
          </button>
        </div>
        <p class="muted">
          Uses ${s.values} intensities from the included
          runs${s.values === 'peptide' ? ' before protein aggregation' : ''}. This selection carries over to the
          analysis.
        </p>
        ${
          !this.groupReady
            ? html`<p class="warning">Assign all included runs to at least two groups in Overview.</p>`
            : this.preparing && !selected
              ? nothing
              : this.active
                ? html`<p>Wait for the current analysis to finish before requesting a preview.</p>`
                : this.previewFailure && !this.previewFailure.calibration
                  ? this.previewAlert()
                  : !selected
                    ? html`<button @click=${() => this.prepare()}>Preview normalization</button>`
                    : nothing
        }
      </section>
      ${selected ? html`${this.diagnosticsPanel(selected)}${this.comparisonChecks()}` : nothing}
    </div>`
  }

  private get overviewSamples() {
    return this.original.map((row) => this.samples.find((r) => r.file === row.file) ?? row)
  }
  private overviewGroups() {
    const runs = this.overviewSamples.map((s) => s.group)
    const labels = [...new Set(runs)].sort()
    return { labels, indices: runs.map((label) => labels.indexOf(label) + 1) }
  }
  private quality() {
    const qc = this.qc!
    const samples = this.overviewSamples
    const incomplete = qc.features - qc.complete
    const inference = this.ws!.inference
    return html`<section class="panel">
      <div class="line">
        <h2>Sample quality</h2>
        ${plotNames.map(
          (p) =>
            html` <button
              class=${this.chart === p ? 'marked' : ''}
              @click=${() => {
                this.chart = p
                void this.draw()
              }}
            >
              ${p}
            </button>`
        )}
      </div>
      ${inference
        ? html`<p>
            <strong>Prozor protein inference</strong> · ${format(inference.inferred_groups)} groups from
            ${format(inference.assigned)} of ${format(inference.input_features)} features.
            ${format(inference.winning_proteins)} winning proteins and ${format(inference.subsumed_proteins)} subsumed proteins.
            Only assigned features enter peptide-based analyses.
          </p>`
        : nothing}
      <p class="muted">
        All ${format(qc.features)} ${qc.level.replaceAll('_', ' ')} entries, before run exclusions.
        ${format(qc.complete)} measured in every run · ${format(incomplete - qc.unmeasured)} in some runs ·
        ${format(qc.unmeasured)} without a positive intensity in any run.
      </p>
      ${
        this.chart === 'Missingness by group'
          ? html`
              <p class="muted">
                Each group includes all features. Density curves use the mean of the observed intensities in that group.
                Features missing from the entire group have no mean.
              </p>
              <div class="group-status" role="status"></div>
              <div class="group-plots">
                ${this.overviewGroups().labels.map(
                  (label) => html`
                    <h3>${label ? 'Group ' + label : 'Unassigned'}</h3>
                    <div class="plots-grid">
                      ${['Feature counts', 'Cumulative counts', 'Mean intensity by missing runs'].map(
                        (title) =>
                          html`<div>
                            <h3>${title}</h3>
                            <div class="group-plot"></div>
                          </div>`
                      )}
                    </div>
                  `
                )}
              </div>
            `
          : html`
              ${
                this.chart === 'Missingness' && incomplete
                  ? html`
                      <p class="muted">
                        One row per feature with a missing intensity.
                        ${
                          incomplete > qc.heatmap.rows.length
                            ? `Showing ${format(qc.heatmap.rows.length)} evenly spaced rows from ${format(incomplete)}.`
                            : ''
                        }
                        <span class="key observed"></span> Observed <span class="key missing"></span> Missing
                      </p>
                    `
                  : nothing
              }
              ${
                this.chart === 'PCA'
                  ? html`<p class="muted">PCA uses log₂ intensities measured in every run.</p>`
                  : nothing
              }
              <div id="chart" class="qc"></div>
            `
      }
      <div class="line sample-legend">
        ${samples.map(
          (row, i) =>
            html` <span class="chip" title=${row.file}>
              <i style=${'background:' + sampleColor(samples, row)}></i>
              ${sampleLabel(row, i)} · ${row.group || 'Unassigned'}${this.samples.includes(row) ? '' : ' (excluded)'}
            </span>`
        )}
      </div>
    </section>`
  }
  private workspace() {
    const ws = this.ws!
    const dea = analyses.includes(this.tab)
    return html`<main>
      <div class="line workspace">
        <div>
          <h1 tabindex="-1">${ws.label}</h1>
          <span class="muted"
            >${ws.runs} runs
            ${
              ws.levels.peptide
                ? ' · ' + format(ws.levels.peptide) + ' peptides'
                : ws.levels.peptidoform_ion
                  ? ' · ' + format(ws.levels.peptidoform_ion) + ' ions'
                  : ''
            }
            ${ws.levels.protein ? ' · ' + format(ws.levels.protein) + ' proteins' : ''}</span
          >
        </div>
        <div class="toolbar">
          <button
            @click=${() =>
              this.task('', async () => {
                await navigator.clipboard.writeText(location.href)
                this.notice = 'Link copied. Anyone with this link can edit the workspace.'
              })}
          >
            Copy link
          </button>
          ${!this.active ? html`<a class="button" @click=${this.exportFile} href=${this.path + '/download'}>Download APB</a>` : nothing}
          <button
            class="danger"
            ?disabled=${!!this.active || !!this.preparing}
            @click=${() => {
              if (confirm('Delete this workspace and all its analyses permanently?')) {
                void this.task('Deleting…', async () => {
                  await get('Delete workspace', this.path, 'DELETE')
                  location.assign(base)
                })
              }
            }}
          >
            Delete
          </button>
        </div>
      </div>
      <nav aria-label="Analysis workflow">
        ${links.map((link, i) => {
          const active = this.tab === link || (i === 2 && dea)
          return html`<button
            class=${active ? 'selected' : ''}
            aria-current=${active ? 'page' : nothing}
            @click=${() => this.navigate(i === 2 ? analyses[0] : link)}
          >
            ${link}
          </button>`
        })}
      </nav>
      ${
        dea
          ? html`<div class="toolbar subnav">
              ${analyses.map(
                (name) =>
                  html`<button class=${this.tab === name ? 'marked' : ''} @click=${() => this.navigate(name)}>
                    ${name}${name === 'Results' ? ' (' + ws.jobs.length + ')' : ''}
                  </button>`
              )}
            </div>`
          : nothing
      }
      ${
        this.tab === 'Overview'
          ? html`<div class="panels">${this.editor()}${this.quality()}</div>`
          : this.tab === 'Normalization'
            ? this.normalization()
            : this.tab === 'New analysis'
              ? html`<div class="split">${this.contrastsEditor()}${this.config()}</div>`
              : this.tab === 'Results'
                ? this.results()
                : this.compareView()
      }
    </main>`
  }

  render() {
    const activity =
      this.busy ||
      this.preparing ||
      (this.active
        ? this.active.name + ' · ' + this.active.state + '…'
        : this.drawing === this.revision
          ? 'Drawing plots…'
          : '')
    return html`<header>
        <div class="frame">
          <a class="brand" href=${base}>${logo} prolfqua</a><span class="divider"></span
          ><span class="sub">APB analysis</span>
          <div class="right">
            ${this.ws ? html`<a href=${base}>New workspace</a>` : nothing}
            <button class="guide" @click=${() => this.querySelector('dialog')!.showModal()}>How it works</button>
          </div>
        </div>
      </header>
      ${
        this.error || activity || this.notice
          ? html`<div role="status" class=${'status ' + (this.error ? 'error' : activity ? 'pending' : '')}>
              ${this.error || activity || this.notice}
              ${
                !this.error && this.fraction !== undefined
                  ? html`<progress aria-label="Progress" max="1" .value=${this.fraction}></progress>`
                  : nothing
              }
            </div>`
          : nothing
      }
      ${this.ws ? this.workspace() : this.home()}
      <apb-attribution></apb-attribution>
      <dialog>
        <form method="dialog"><button>Close</button></form>
        <h2>Using prolfqua</h2>
        <ol>
          <li>Open a benchmark or upload a ZIP of one APB Parquet directory, including its manifest.</li>
          <li>Check groups and exclude unwanted runs. Use a subject identifier for complete paired designs.</li>
          <li>Review distributions in Normalization. Filling missing values affects the heatmap and PCA only.</li>
          <li>
            In Differential expression, select controls or edit the contrasts. Run several methods under different names
            to compare them.
          </li>
          <li>Download the complete APB ZIP to keep your results. H5AD export requires two-group contrasts.</li>
        </ol>
        <p>
          Keep the workspace link private. Anyone with the link can make changes. Data expire after 30 days without use.
        </p>
      </dialog>`
  }
}
customElements.define('prolfqua-app', ProlfquaApp)
