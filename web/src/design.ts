import type { Contrast, Sample } from './types.ts'

export function term(label: string) {
  return 'G_' + label.replace(/\s/g, '').replace(/[^a-zA-Z0-9_.]/g, '_')
}

export function groups(rows: Sample[]) {
  return [...new Set(rows.map((r) => r.group).filter(Boolean))].sort()
}

export function contrasts(rows: Sample[]): Contrast[] {
  const labels = groups(rows)
  const controls = labels.filter((label) => rows.some((r) => r.group === label && r.CONTROL === 'C'))
  return controls.flatMap((ctrl) =>
    labels
      .filter((label) => label !== ctrl)
      .map((label) => ({
        name: term(label).slice(2) + '_vs_' + term(ctrl).slice(2),
        expression: term(label) + ' - ' + term(ctrl)
      }))
  )
}

export function designTable(data: Sample[], comparisons: Contrast[]) {
  const columns = [...new Set(data.flatMap((r) => Object.keys(r)))].filter((k) => k !== 'CONTROL')
  const rows = Array.from({ length: Math.max(data.length, comparisons.length) }, (_, i) => [
    ...columns.map((k) => data[i]?.[k] ?? ''),
    comparisons[i]?.name ?? '',
    comparisons[i]?.expression ?? ''
  ])
  return (
    [[...columns, 'ContrastName', 'Contrast'], ...rows]
      .map((row) => row.map((x) => '"' + x.replaceAll('"', '""') + '"').join('\t'))
      .join('\n') + '\n'
  )
}

export function importTable(rows: Sample[], files: Sample[]) {
  const included = rows.filter((r) => r.file)
  const names = new Set(files.map((r) => r.file))
  if (!included.length || included.some((r) => !names.delete(r.file)))
    throw Error('Check duplicate or unknown file names.')
  const samples = included.map((r) => {
    const { Contrast, ContrastName, ...rest } = r
    return {
      ...rest,
      name: r.name || r.file,
      group: r.group || '',
      subject: r.subject || '',
      CONTROL: r.CONTROL || ''
    }
  })
  const custom = rows
    .filter((r) => r.Contrast || r.ContrastName)
    .map((r) => ({ name: r.ContrastName ?? '', expression: r.Contrast ?? '' }))
  return { samples, custom }
}

export function editableRows(samples: Sample[], custom?: Contrast[]) {
  if (!custom) return samples
  return Array.from({ length: Math.max(samples.length, custom.length) }, (_, i) => ({
    ...samples[i],
    ContrastName: custom[i]?.name ?? '',
    Contrast: custom[i]?.expression ?? ''
  }))
}
