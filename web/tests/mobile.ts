import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium, webkit, type Locator } from 'playwright'
import { startServer } from './server.ts'

async function inView(locator: Locator) {
  await locator.waitFor()
  const { top, bottom, height } = await locator.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return { top: rect.top, bottom: rect.bottom, height: window.innerHeight }
  })
  assert.ok(top >= 0 && bottom <= height, `${locator} at ${top}–${bottom} outside viewport 0–${height}`)
}

for (const engine of [chromium, webkit]) {
  test(`${engine.name()} shows feedback and opens the sample view after a benchmark tap`, async (t) => {
    const base = await startServer(t)
    const browser = await engine.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true })
    page.setDefaultTimeout(8000)
    await page.goto(base)
    const example = page.getByRole('button', { name: /IonStar/ })
    await example.evaluate((button) => button.scrollIntoView({ block: 'center' }))
    // Hold the first request until the user can see the progress message, then simulate a lost connection.
    let rejectRequest!: () => void
    const offline = new Promise<void>((resolve) => {
      rejectRequest = resolve
    })
    await page.route(
      '**/workspaces?example=*',
      async (route) => {
        await offline
        await route.abort()
      },
      { times: 1 }
    )
    await example.tap()
    try {
      await inView(page.getByRole('status').filter({ hasText: 'Opening IonStar' }))
    } finally {
      rejectRequest()
    }
    await inView(page.getByRole('status').filter({ hasText: 'Cannot reach the prolfqua server' }))
    for (const label of ['IonStar', 'Q Exactive']) {
      await page.getByRole('button', { name: new RegExp(label) }).tap()
      await inView(page.getByRole('heading', { name: label, exact: true }))
      await inView(page.getByRole('heading', { name: 'Sample annotation' }))
      assert.match(page.url(), /#[a-f0-9]{48}$/)
      assert.equal(await page.title(), label + ' · prolfqua')
      await page.goBack()
      await page.getByRole('heading', { name: 'Try benchmark data' }).waitFor()
    }
  })
}

test('the normalization preview retains original run numbers and passes the selected method to DEA', async (t) => {
  const base = await startServer(t)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true })
  page.setDefaultTimeout(60000)
  await page.goto(base)
  await page.getByRole('button', { name: /Q Exactive/ }).tap()
  const tab = (name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true })
  await page.getByLabel('name 1', { exact: true }).fill('Renamed')
  await page.getByLabel('Include run 2', { exact: true }).uncheck()
  await tab('Normalization').tap()
  const legend = page.locator('.sample-legend')
  await legend.waitFor()
  assert.match(await legend.innerText(), /Renamed/)
  assert.doesNotMatch(await legend.innerText(), /Run 2 ·/)
  assert.match(await legend.innerText(), /Run 6 ·/)
  await page.locator('.diagnostic-plot .scatterlayer').nth(1).waitFor()
  assert.equal(await page.locator('.diagnostic-plot').count(), 2)
  await page.getByRole('button', { name: 'Heatmap', exact: true }).tap()
  await page.getByLabel('Sample-based imputation').check()
  await page.locator('.heatmaplayer image').first().waitFor()
  assert.match(await legend.innerText(), /filled/)
  await page.getByRole('combobox', { name: 'Normalization' }).selectOption('robscale')
  await page.locator('.stats .highlight').filter({ hasText: 'Robust scaling' }).waitFor()
  await tab('Differential expression').tap()
  assert.match(await page.locator('.chosen').innerText(), /Robust scaling/)
  await page.getByRole('button', { name: 'Run analysis', exact: true }).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
})
