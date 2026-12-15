// SPDX-License-Identifier: MIT
// Phase D browser + accessibility evidence for the three sure-store generic
// catalog components. Env-gated so the plain `npm test` gate stays
// dependency-free; run with:
//
//   SURE_STORE_BROWSER=1 node --test verification/generic-components.browser.test.mjs
//
// The page is the same standalone demo committed under components/demos/.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const enabled = process.env.SURE_STORE_BROWSER === '1'
const EXECUTABLE = process.env.SURE_STORE_CHROME ?? process.env.SURE_MAIL_CHROME ?? '/usr/bin/google-chrome'
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const NAMES = ['tree-table', 'split-line-editor', 'approval-banner']

function readGolden(name) {
  return JSON.parse(readFileSync(join(ROOT, 'components', 'fixtures', `${name}.golden.json`), 'utf8'))
}

function readDemo(name) {
  return readFileSync(join(ROOT, 'components', 'demos', `${name}.html`), 'utf8')
}

test('generic component browser coverage', { skip: !enabled, timeout: 120000 }, async (t) => {
  const browser = await chromium.launch({ executablePath: EXECUTABLE, headless: true, args: ['--no-sandbox'] })
  t.after(() => browser.close())
  const page = await browser.newPage()

  for (const name of NAMES) {
    await t.test(name, async () => {
      await page.setContent(readDemo(name), { waitUntil: 'load' })
      await page.waitForSelector('#app > *')
      const text = await page.evaluate(() => {
        const values = Array.from(document.querySelectorAll('input, textarea, select'))
          .map((input) => input.value)
          .join(' ')
        return `${document.body.textContent ?? ''} ${values}`
      })
      const expect = readGolden(name).fixture.expect
      for (const value of expect.html_contains ?? []) {
        assert.ok(text.includes(value), `${name}: rendered text is missing ${JSON.stringify(value)}`)
      }
      if (name === 'tree-table') {
        assert.ok((await page.locator('table.sure-tree-table').count()) === 1, 'tree-table: root table')
        assert.ok((await page.locator('th.sure-tree-table__header').count()) >= 1, 'tree-table: headers')
        assert.ok((await page.locator('.sure-tree-table__toggle').count()) >= 1, 'tree-table: toggles')
        assert.ok((await page.locator('.sure-tree-table__node').count()) >= 1, 'tree-table: nodes')
      }
      if (name === 'split-line-editor') {
        assert.ok((await page.locator('form.sure-form table.sure-table').count()) === 1, 'split-line-editor: grid')
        assert.ok((await page.locator('.sure-num').count()) >= 1, 'split-line-editor: numeric cells')
      }
      if (name === 'approval-banner') {
        assert.ok((await page.locator('section.sure-panel').count()) === 1, 'approval-banner: root')
        assert.ok((await page.locator('button.btn-primary').count()) >= 1, 'approval-banner: approve action')
      }
    })
  }

  await t.test('Accessibility invariant', async () => {
    for (const name of NAMES) {
      await page.setContent(readDemo(name), { waitUntil: 'load' })
      const unnamed = await page.evaluate(() =>
        [...document.querySelectorAll('button')].filter(
          (button) => !(button.getAttribute('aria-label') || button.textContent || '').trim(),
        ).length,
      )
      assert.equal(unnamed, 0, `${name}: every button has an accessible name`)
      const tablesWithoutHead = await page.evaluate(
        () => [...document.querySelectorAll('table')].filter((table) => table.querySelectorAll('th').length === 0).length,
      )
      assert.equal(tablesWithoutHead, 0, `${name}: every table has a header`)
    }
  })

  await t.test('sure-ui component CSS present', async () => {
    for (const name of NAMES) {
      await page.setContent(readDemo(name), { waitUntil: 'load' })
      const styled = await page.evaluate(() =>
        [...document.styleSheets].some((sheet) => {
          try {
            return [...sheet.cssRules].some(
              (rule) => rule.cssText?.includes('.sure-tree-table') || rule.cssText?.includes('.sure-num') || rule.cssText?.includes('.sure-panel'),
            )
          } catch {
            return false
          }
        }),
      )
      assert.equal(styled, true, `${name}: sure-ui component CSS present`)
    }
  })
})
