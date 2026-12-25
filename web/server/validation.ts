import type { Method, RequestData, Sample } from '../src/types.ts'

export const analysisName = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}$/
export function samples(values: Sample[], runs: string[]) {
  if (!Array.isArray(values) || !values.length) throw Error('Include at least one run.')
  const known = new Set(runs)
  for (const row of values) {
    if (!known.delete(row.file)) throw Error('Each included file must match one APB run exactly.')
    for (const [key, value] of Object.entries(row)) {
      if (!key || typeof value !== 'string' || /[\r\n\t]/.test(key + value)) throw Error('Invalid annotation cell.')
    }
  }
  return values
}

export function validate(input: RequestData, runs: string[], methods: Method[]) {
  const groups = new Set(samples(input.samples, runs).map((s) => (s.group ?? '').trim()))
  if (groups.size < 2 || groups.has('')) throw Error('Assign every included run to a group.')
  if (!Array.isArray(input.contrasts) || !input.contrasts.length) throw Error('Add a contrast.')
  const names = new Set<string>()
  for (const { name, expression } of input.contrasts) {
    if (typeof name !== 'string' || typeof expression !== 'string' || !analysisName.test(name) || names.has(name))
      throw Error('Give each contrast a unique name.')
    // Only arithmetic and group symbols, never R function calls or statements.
    if (!/^[a-zA-Z0-9_ .()+*/-]+$/.test(expression) || /[\w.)] *\(/.test(expression)) {
      throw Error('Use group names and arithmetic in a contrast.')
    }
    names.add(name)
  }
  const { level, values, normalization, method } = input.settings
  const entry = methods.find((m) => m.name === method.name)
  if (
    !entry ||
    !['peptide', 'protein'].includes(level) ||
    !['peptide', 'protein'].includes(values) ||
    !['vsn', 'log2', 'robscale_lowcv'].includes(normalization)
  )
    throw Error('Unknown analysis setting.')
  if (entry.needs === 'nested' && (level !== 'protein' || values !== 'peptide')) {
    throw Error('Nested models need peptide values and protein output.')
  }
  if (level === 'peptide' && values !== level) throw Error('Peptide analysis requires peptide values.')
  for (const [key, value] of Object.entries(method)) {
    const property = entry.schema.properties[key]
    if (
      !Object.hasOwn(entry.schema.properties, key) ||
      ![property.type].flat().includes(value === null ? 'null' : typeof value) ||
      (property.enum && !property.enum.includes(String(value)))
    )
      throw Error('Invalid method parameter ' + key)
  }
  return { samples: input.samples, contrasts: input.contrasts, settings: { level, values, normalization, method } }
}
