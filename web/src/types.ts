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
  normalization: 'vsn' | 'log2' | 'robscale_lowcv'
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
  runs: number
}
export interface Example extends Info {
  id: string
  record: string
  groups: number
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
  pca: { coords: number[][]; variance: number[] } | null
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
