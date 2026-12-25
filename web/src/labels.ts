import type { Sample } from './types.ts'
import { groups } from './design.ts'

export const palette = ['#1461a3', '#078677', '#d9791f', '#8448ba', '#b73965', '#62738b']

export function sampleLabel(s: Sample, i: number) {
  return s.name && s.name !== s.file && s.name.length <= 18 ? s.name : 'Run ' + (i + 1)
}

export function sampleColor(samples: Sample[], s: Sample) {
  return palette[groups(samples).indexOf(s.group) % palette.length] ?? '#b9c8d5'
}
