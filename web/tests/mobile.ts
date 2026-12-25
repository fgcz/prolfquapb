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
    await page.route('**/api/examples', async (route) => {
      const response = await route.fetch()
      const entries = await response.json()
      entries.find((entry: { id: string }) => entry.id === 'IonStar_MaxQuant').studio = true
      await route.fulfill({ json: entries })
    })
    let finish!: () => void
    const transfer = new Promise<void>((resolve) => {
      finish = resolve
    })
    await page.route('**/api/examples/IonStar_MaxQuant', async (route) => {
      if (route.request().method() === 'GET') await transfer
      await route.fulfill({ json: { state: 'ready' } })
    })
    await page.route('**/api/examples/IonStar_MaxQuant', (route) => route.fulfill({ json: { state: 'inspecting' } }), {
      times: 1
    })
    await page.goto(base)
    const search = page.getByRole('searchbox', { name: 'Filter benchmarks' })
    await search.fill('single cell DIA-NN')
    await page.getByRole('button', { name: 'Single cell', exact: true }).waitFor()
    assert.equal(await page.locator('.example').count(), 1)
    await search.fill('')
    const example = page.getByRole('button', { name: 'IonStar', exact: true })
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
      const progress = page.getByRole('progressbar')
      await inView(progress)
      assert.equal(await progress.evaluate((p) => (p as HTMLProgressElement).position), 0.5)
    } finally {
      finish()
    }
    try {
      await inView(page.getByRole('status').filter({ hasText: 'Opening IonStar' }))
    } finally {
      rejectRequest()
    }
    await inView(page.getByRole('status').filter({ hasText: 'Cannot reach the prolfqua server' }))
    for (const label of ['IonStar', 'Q Exactive']) {
      await page.getByRole('button', { name: label, exact: true }).tap()
      await inView(page.getByRole('heading', { name: label, exact: true }))
      await inView(page.getByRole('heading', { name: 'Sample annotation' }))
      assert.match(page.url(), /#[a-f0-9]{48}$/)
      assert.equal(await page.title(), label + ' · prolfqua')
      await page.goBack()
      await page.getByRole('heading', { name: 'Try benchmark data' }).waitFor()
    }
  })
}

test('missingness shows individual peptides and updates all three panels when group membership changes', async (t) => {
  const base = await startServer(t)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true })
  await page.goto(base)
  await page.getByRole('button', { name: 'Q Exactive', exact: true }).tap()
  await page.locator('#chart .heatmaplayer image').first().waitFor()
  await page.getByText(/2,357 without a positive intensity/).waitFor()
  await page.getByRole('button', { name: 'Missingness by group' }).tap()
  const panels = page.locator('.group-plot')
  await panels.nth(5).locator('.scatterlayer .js-line').first().waitFor()
  assert.equal(await panels.count(), 6)
  assert.equal(await panels.first().locator('.barlayer .point').count(), 4)
  assert.match(await panels.nth(1).innerText(), /46,560/)
  await page.getByLabel('group 1', { exact: true }).fill('A')
  await panels.first().locator('.barlayer .point').nth(4).waitFor()
  assert.equal(await panels.nth(3).locator('.barlayer .point').count(), 3)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
})

test('the normalization preview retains original run numbers and passes the selected method to DEA', async (t) => {
  const base = await startServer(t)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true })
  page.setDefaultTimeout(60000)
  await page.goto(base)
  await page.getByRole('button', { name: 'Q Exactive', exact: true }).tap()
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
  await page.getByRole('button', { name: 'Mean vs SD', exact: true }).tap()
  await page.getByText(/LOESS/).first().waitFor()
  for (const plot of await page.locator('.diagnostic-plot').all()) {
    await plot.getByText('Standard deviation', { exact: true }).waitFor()
    assert.equal(await plot.locator('.scatterlayer .js-line').count(), 1)
  }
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

test('empty and malformed benchmark replies identify the operation and HTTP status', async (t) => {
  const base = await startServer(t)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true })
  await page.goto(base)
  for (const [status, body, detail] of [
    [200, '', 'empty response'],
    [404, '', 'empty response'],
    [502, '<html>private data</html>', 'invalid JSON'],
    [200, '{"private data":', 'invalid JSON'],
    [422, '{"error":"Unknown example."}', 'Unknown example.']
  ] as const) {
    await page.route('**/workspaces?example=*', (r) => r.fulfill({ status, body }), { times: 1 })
    await page.getByRole('button', { name: 'IonStar', exact: true }).tap()
    const error = page.locator('.status.error')
    await inView(error)
    const message = await error.innerText()
    assert.match(message, /Open benchmark/)
    assert.ok(message.includes('POST') && message.includes(String(status)), message)
    assert.ok(message.includes(detail), message)
    assert.doesNotMatch(message, /private data|\/workspaces|[a-f0-9]{48}/)
  }
})

test('a failed null split retries calibration and a lost poll resumes the same job', async (t) => {
  const base = await startServer(t)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true })
  page.setDefaultTimeout(45000)
  await page.goto(base)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.getByRole('button', { name: 'Q Exactive', exact: true }).tap()
  await button('Normalization').tap()
  await page.locator('.diagnostic-plot .main-svg').first().waitFor()
  const path = '**/plots/normalization'
  const submissions: boolean[] = []
  const polls: string[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('/plots/normalization')) submissions.push(JSON.parse(r.postData()!).calibration)
    else if (r.url().includes('/plots/normalization/')) polls.push(r.url())
  })
  await page.route(path, (r) => r.fulfill({ status: 502, body: '' }), { times: 1 })
  await button('Run null-split check').tap()
  const alert = page.getByRole('alert')
  await inView(alert)
  assert.match(await alert.innerText(), /null-split.*POST.*502/i)
  assert.deepEqual(submissions, [true])
  await page.route(path + '/*', (r) => r.fulfill({ status: 200, body: '' }), { times: 1 })
  await button('Retry null-split check').tap()
  await inView(alert.filter({ hasText: 'GET' }))
  assert.doesNotMatch(await alert.innerText(), /[0-9a-f]{48}/)
  assert.deepEqual(submissions, [true, true])
  assert.equal(polls.length, 1)
  await button('Resume null-split check').tap()
  await page.locator('[data-label="Splits"]').filter({ hasText: '9' }).waitFor()
  assert.deepEqual(submissions, [true, true])
  assert.equal(new Set(polls).size, 1)
  assert.ok(polls.length > 1)
})
