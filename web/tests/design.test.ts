import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contrasts, designTable, editableRows, importTable } from '../src/design.ts'

const a = ['A', 'B', 'C'].map((group, i) => ({
  file: 'file' + i,
  name: 'sample' + i,
  group,
  CONTROL: i ? 'T' : 'C',
  subject: ''
}))
test('group controls, editable differences and extra rows survive saving the design', () => {
  const auto = contrasts(a)
  assert.deepEqual(
    auto.map((c) => c.expression),
    ['G_B - G_A', 'G_C - G_A']
  )
  const custom = [
    ...auto,
    { name: 'delta', expression: 'B_vs_A - C_vs_A' },
    { name: 'reverse', expression: 'G_A - G_B' }
  ]
  const restored = importTable(editableRows(a, custom), a)
  assert.deepEqual(restored, { samples: a, custom })
  assert.match(designTable(a, custom), /"reverse"\t"G_A - G_B"/)
  assert.equal(contrasts(a.map((r) => ({ ...r, CONTROL: 'C' }))).length, 6)
})
