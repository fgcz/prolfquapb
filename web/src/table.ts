import { TabulatorFull as Tabulator } from 'tabulator-tables'
import 'tabulator-tables/dist/css/tabulator.min.css'

const rank = ['contrast', 'fasta_gene_names', 'protein_Id', 'peptide_Id', 'estimate', 'FDR', 'p.value', 'significant']
const caption: Record<string, string> = {
  protein_Id: 'Protein',
  peptide_Id: 'Peptide',
  fasta_gene_names: 'Gene',
  inferred_winning_proteins: 'Winning proteins',
  inferred_subsumed_proteins: 'Subsumed proteins',
  inferred_group_peptide_count: 'Peptides in group',
  inferred_group_protein_count: 'Proteins in group',
  estimate: 'Log₂ FC',
  'p.value': 'p-value',
  significant: 'Significant',
  contrast: 'Contrast'
}

export function table(el: HTMLElement, rows: object[]) {
  const fields = Object.keys(rows[0] ?? {})
  const keys = [...rank.filter((k) => fields.includes(k)), ...fields.filter((k) => !rank.includes(k))]
  return new Tabulator(el, {
    data: rows,
    height: 440,
    layout: 'fitDataStretch',
    columns: keys.map((field) => ({
      field,
      title: caption[field] ?? field,
      headerFilter: 'input',
      maxWidth: 330,
      minWidth: 110,
      formatter: (cell) => {
        const value = cell.getValue()
        const span = document.createElement('span')
        span.textContent = typeof value === 'number' ? String(Number(value.toPrecision(5))) : String(value ?? '')
        return span
      }
    })),
    nestedFieldSeparator: false
  })
}
