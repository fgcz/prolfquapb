export interface Sample {
  file: string
  name: string
  group: string
  subject: string
  CONTROL: string
  [column: string]: string
}
export interface Contrast {
  name: string
  expression: string
}
export interface Settings {
  level: 'protein' | 'peptide'
  values: 'protein' | 'peptide'
  normalization: Normalization
  method: { name: string; [parameter: string]: unknown }
}
export interface RequestData {
  samples: Sample[]
  contrasts: Contrast[]
  settings: Settings
}
export interface Property {
  type: string | string[]
  enum?: string[]
  default?: string | boolean | number
}
export interface Method {
  name: string
  needs: string
  schema: { properties: Record<string, Property> }
}
export interface Info {
  label: string
  levels: Record<string, number>
  inference?: {
    inferred_groups: number
    assigned: number
    input_features: number
    winning_proteins: number
    subsumed_proteins: number
  } | null
  runs: number
}
export interface Example extends Info {
  id: string
  source: string
  software: string
  studio: boolean
  groups?: number
}
export interface Job {
  name: string
  settings: Settings
  state: 'queued' | 'running' | 'done' | 'failed'
  error?: string
  rows?: number
  hits?: number
}
export interface Workspace extends Info {
  id: string
  jobs: Job[]
}
export interface QC {
  level: string
  counts: Record<string, number>[]
  features: number
  complete: number
  unmeasured: number
  heatmap: {
    rows: string[]
    runs: number[]
    labels: string[]
    tree: { merge: [number, number][]; height: number[] } | null
  }
  pca: { coords: number[][]; variance: number[]; features: number } | null
  missing: number[]
  quantiles: number[][]
  correlation: number[][]
}
export interface Result {
  protein_Id: string
  peptide_Id?: string
  fasta_gene_names?: string
  contrast: string
  estimate: number
  FDR: number | null
  significant: boolean
}
export interface Comparison {
  coverage: { estimated_by: string; pairs: number }[]
  aligned: Record<string, unknown>[]
  conflicts: Record<string, unknown>[]
}

export const normalizations = ['vsn', 'robscale', 'robscale_lowcv', 'log2'] as const
export type Normalization = (typeof normalizations)[number]
export type Curve = { x: number[]; y: number[] } | null
export interface MissingGroup {
  counts: number[]
  density: Curve[]
}
export interface Preview {
  features: number
  before: Curve[]
  after: Curve[]
  spread: { group: string; cv: number[]; log2: number[]; normalized: number[] }[]
  meanBefore: number[][]
  meanAfter: number[][]
  trendBefore: Curve
  trendAfter: Curve
  views: {
    features: string[]
    observed: (number | null)[][]
    imputed: number[][]
    pca: QC['pca']
    filledPca: QC['pca']
    missing: number[]
  }
  check: {
    eta: number
    used: number
    sampled: number
    null?: { splits: number; p05: number; fdr: number; ks: number }
  } | null
}

export interface PreviewJob {
  name: string
  state: Job['state']
  preview?: Preview
  error?: string
}
