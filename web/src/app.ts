import { LitElement, html, nothing, svg } from 'lit'
import { live } from 'lit/directives/live.js'
import './app.css'
import './attribution.ts'
import { api, base, get, readTable, workspaces } from './api.ts'
import { contrasts, designTable, editableRows, groups, importTable, term } from './design.ts'
import type { Comparison, Contrast, Example, Job, Method, QC, Result, Sample, Settings, Workspace } from './types.ts'

const format = (n: number) => n.toLocaleString('en-US')
const value = (e: Event) => (e.target as HTMLInputElement).value
const links = ['Samples', 'Quality control', 'Results', 'Compare']
const plotNames = ['PCA', 'Correlation', 'Intensity', 'Missing values']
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
  private methods: Method[] = []
  private ws?: Workspace
  private original: Sample[] = []
  private samples: Sample[] = []
  private qc?: QC
  private custom?: Contrast[]
  private name = 'analysis_1'
  private settings: Settings = {
    level: 'protein',
    values: 'peptide',
    normalization: 'vsn',
    method: { name: 'lm_impute' }
  }
  private busy = ''
  private error = ''
  private notice = ''
  private tab = 'Samples'
  private chart = 'PCA'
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
    void this.task('', async () => {
      ;[this.examples, this.methods] = await Promise.all([
        get<Example[]>(api + '/examples'),
        get<Method[]>(api + '/methods')
      ])
      const id = location.hash.slice(1)
      if (id) await this.open(await get<Workspace>(workspaces + '/' + id))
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
      this.requestUpdate()
    }
  }

  private async open(ws: Workspace) {
    const path = workspaces + '/' + ws.id
    const [original, samples, qc] = await Promise.all([
      get<Sample[]>(path + '/annotation/original'),
      get<Sample[]>(path + '/annotation'),
      get<QC>(path + '/plots/qc')
    ])
    this.original = original
    const design = importTable(samples, original)
    this.samples = design.samples
    this.custom = design.custom.length ? design.custom : undefined
    this.ws = ws
    this.qc = qc
    this.name = this.nextName()
    if (!ws.levels.peptide && !ws.levels.peptidoform_ion) this.settings.values = 'protein'
    document.title = ws.label + ' · prolfqua'
    if (this.active) this.watch()
  }
  private nextName() {
    let n = 1
    while (this.ws!.jobs.some((j) => j.name === 'analysis_' + n)) n++
    return 'analysis_' + n
  }
  private async create(input: File | Example) {
    if (this.busy) return
    const label = input instanceof File ? 'Preparing the workspace…' : 'Opening ' + input.label + '…'
    await this.task(label, async () => {
      if (input instanceof File && input.size > 2_000_000_000) throw Error('Upload a ZIP up to 2 GB.')
      const url = input instanceof File ? workspaces : workspaces + '?example=' + input.id
      const ws = await get<Workspace>(url, 'POST', input instanceof File ? input : undefined)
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
        this.ws = await get<Workspace>(this.path)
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
    this.notice = ''
    this.error = ''
    this.requestUpdate()
    if (tab === 'Results') {
      await this.show(this.selected || this.active?.name || this.complete.at(-1)?.name || '')
    } else if (tab === 'Quality control') {
      await this.draw()
    } else if (tab === 'Compare') {
      if (!this.pair.length) this.pair = this.complete.slice(0, 2).map((j) => j.name)
      await this.draw()
    }
  }
  private async draw() {
    const rev = ++this.revision
    this.requestUpdate()
    await this.updateComplete
    this.table?.destroy()
    this.table = undefined
    const chart = this.querySelector<HTMLElement>('#chart')
    const grid = this.querySelector<HTMLElement>('#grid')
    if (chart) {
      const charts = await import('./charts.ts')
      if (this.revision !== rev) return
      if (this.tab === 'Quality control') {
        const names = this.original.map((row) => this.samples.find((r) => r.file === row.file) ?? row)
        await charts.quality(chart, this.qc!, names, this.chart)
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
      await get(this.path + '/annotation', 'PUT', editableRows(this.samples, this.custom))
      this.changed = false
      this.notice = 'Sample annotation saved.'
    })
  }
  private run() {
    void this.task('Submitting…', async () => {
      const request = { samples: this.samples, contrasts: this.planned, settings: this.settings }
      const job = await get<Job>(this.path + '/dea/' + encodeURIComponent(this.name), 'PUT', request)
      this.ws!.jobs.push(job)
      this.selected = job.name
      this.name = this.nextName()
      this.watch()
      await get(this.path + '/annotation', 'PUT', editableRows(this.samples, this.custom))
      this.changed = false
      await this.navigate('Results')
    })
  }
  private compare() {
    void this.task('Comparing analyses…', async () => {
      this.comparison = await get<Comparison>(this.path + '/comparison?dea=' + this.pair.join(','))
      await this.draw()
    })
  }
  private edit() {
    this.changed = true
    this.requestUpdate()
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
      await get(this.path + '/dea/' + name, 'DELETE')
      this.ws = await get<Workspace>(this.path)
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
        this.path + '/dea/' + name + '/request'
      )
      this.samples = input.samples
      this.custom = input.contrasts
      this.settings = input.settings
      this.edit()
      await this.navigate('Samples')
    })
  }

  private home() {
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
          <p class="muted">Choose Q Exactive or IonStar to open a fresh copy with sample groups assigned.</p>
          ${this.examples.map(
            (ex) =>
              html`<article>
                <button class="example" ?disabled=${!!this.busy} @click=${() => this.create(ex)}>
                  <span class="dataset"><strong>${ex.label}</strong><span class="tag">MaxQuant</span></span>
                  <span class="metric"
                    >${ex.runs} runs · ${ex.groups} groups · ${format(ex.levels.protein)} proteins</span
                  >
                  <span class="go">${arrow}</span>
                </button>
                <a href=${'https://zenodo.org/records/' + ex.record} target="_blank" rel="noopener"
                  >Zenodo ${ex.record} ↗</a
                >
              </article>`
          )}
        </section>
      </div>
      <div class="privacy">
        <strong>Workspace access</strong
        ><span
          >Anyone with the link can view, edit and delete the data. Workspaces expire after 30 days of
          inactivity.</span
        >
      </div>
    </main>`
  }

  private editor() {
    const columns = [...new Set(this.samples.flatMap((r) => Object.keys(r)))].filter(
      (k) => !['file', 'CONTROL'].includes(k)
    )
    const labels = groups(this.samples)
    const terms = [...labels.map(term), ...this.planned.map((c) => c.name).filter(Boolean)]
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
              ${columns.map((k) => html`<th>${k}</th>`)}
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
                    <b>${i + 1}</b> ${original.file.length > 26
                      ? original.file.slice(0, 8) + '…' + original.file.slice(-12)
                      : original.file}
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
              </tr>`
            })}
          </tbody>
        </table>
      </div>
      <div class="line space">
        <h3>Control groups</h3>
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

  private config() {
    const s = this.settings
    const features = this.ws!.levels
    const input = this.nested
      ? 'nested'
      : s.level === 'peptide'
        ? 'peptide'
        : s.values === 'protein'
          ? 'software'
          : 'aggregate'
    const models = this.methods.filter((m) => (m.needs === 'nested') === this.nested)
    const fields = models.find((m) => m.name === s.method.name)?.schema.properties ?? {}
    const valid =
      this.samples.every((row) => row.group.trim()) &&
      groups(this.samples).length >= 2 &&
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
      <label
        >Report and input<select
          @change=${(e: Event) => {
            const v = value(e)
            s.values = v === 'software' ? 'protein' : 'peptide'
            s.level = v === 'peptide' ? 'peptide' : 'protein'
            if ((v === 'nested') !== this.nested) s.method = { name: v === 'nested' ? 'ropeca_nested' : 'lm_impute' }
            this.requestUpdate()
          }}
        >
          ${
            features.peptide || features.peptidoform_ion
              ? html` <option value="aggregate" .selected=${input === 'aggregate'}>Proteins · median polish</option>
                  <option value="nested" .selected=${input === 'nested'}>Proteins · nested model</option>
                  <option value="peptide" .selected=${input === 'peptide'}>Peptides</option>`
              : nothing
          }
          ${features.protein ? html`<option value="software" .selected=${input === 'software'}>Proteins · software values</option>` : nothing}
        </select></label
      >
      <label
        >Normalization<select
          @change=${(e: Event) => {
            s.normalization = value(e) as Settings['normalization']
            this.requestUpdate()
          }}
        >
          ${['vsn', 'robscale_lowcv', 'log2'].map((v) => html`<option .selected=${v === s.normalization}>${v}</option>`)}
        </select></label
      >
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
      <button class="primary" ?disabled=${!valid || !!this.busy || !!this.active} @click=${this.run}>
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
          ? html`<p>Run an analysis from the Samples tab to see its results here.</p>`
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
                            html`<a class="button" href=${path + '/' + ext}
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
        <button class="primary" ?disabled=${this.pair.length < 2 || !!this.busy} @click=${this.compare}>
          Compare
        </button>
      </div>
      ${
        this.comparison
          ? html` <div class="line space">
                <h3>Coverage</h3>
                ${this.comparison.coverage.map((row) => html`<span class="chip">${row.estimated_by} <b>${format(row.pairs)}</b></span>`)}
                <a href=${this.path + '/comparison/xlsx?dea=' + this.pair.join(',')}>Download Excel</a>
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

  private quality() {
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
      <p class="muted">
        All runs, before exclusions. Positive ${this.qc!.level.replaceAll('_', ' ')} intensities on the log₂ scale.
        ${this.chart === 'PCA' ? 'PCA uses features measured in every run.' : ''}
      </p>
      <div id="chart" class="qc"></div>
      <div class="line">
        ${this.original.map(
          (row, i) =>
            html`<span class="chip" title=${row.file}>
              Run ${i + 1} · ${this.samples.find((r) => r.file === row.file)?.group ?? 'excluded'}</span
            >`
        )}
      </div>
    </section>`
  }
  private workspace() {
    const ws = this.ws!
    return html`<main>
      <div class="line workspace">
        <div>
          <h1 tabindex="-1">${ws.label}</h1>
          <span class="muted"
            >${ws.runs} runs ${ws.levels.peptide ? ' · ' + format(ws.levels.peptide) + ' peptides' : ''}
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
          ${!this.active ? html`<a class="button" href=${this.path + '/download'}>Download APB</a>` : nothing}
          <button
            class="danger"
            ?disabled=${!!this.active}
            @click=${() => {
              if (confirm('Delete this workspace and all its analyses permanently?')) {
                void this.task('Deleting…', async () => {
                  await get(this.path, 'DELETE')
                  location.assign(base)
                })
              }
            }}
          >
            Delete
          </button>
        </div>
      </div>
      <nav>
        ${links.map(
          (link) =>
            html`<button class=${this.tab === link ? 'selected' : ''} @click=${() => this.navigate(link)}>
              ${link}${link === 'Results' && ws.jobs.length ? ' (' + ws.jobs.length + ')' : ''}
            </button>`
        )}
      </nav>
      ${
        this.tab === 'Samples'
          ? html`<div class="split">${this.editor()}${this.config()}</div>`
          : this.tab === 'Quality control'
            ? this.quality()
            : this.tab === 'Results'
              ? this.results()
              : this.compareView()
      }
    </main>`
  }

  render() {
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
        this.error || this.busy || this.notice
          ? html`<div role="status" class=${'status ' + (this.error ? 'error' : this.busy ? 'pending' : '')}>
              ${this.error || this.busy || this.notice}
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
          <li>Select controls or edit the contrasts. Run several methods under different names to compare them.</li>
          <li>Download the complete APB ZIP to keep your results. H5AD export requires two-group contrasts.</li>
        </ol>
        <p>
          Keep the workspace link private. Anyone with the link can make changes. Data expire after 30 days without
          use.
        </p>
      </dialog>`
  }
}
customElements.define('prolfqua-app', ProlfquaApp)
