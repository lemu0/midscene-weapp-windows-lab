import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { RemoteDevice } from '@midscene/connect'
import { PNG } from 'pngjs'
import { serveScreen } from '../../device.mjs'
import { find, modalButtons } from './recognize.mjs'
import { connectWindow, visionScreen } from './host.mjs'

export async function verify({ mp, port, project, title, output, cases }) {
  mkdirSync(output, { recursive: true })
  const info = await mp.systemInfo()
  const report = { model: info.model, sdk: info.SDKVersion, cases: [] }
  const host = await connectWindow(port, title, project)
  let current, route, run
  const screen = visionScreen({
    host,
    async check() {
      const page = await mp.currentPage()
      if (page.path !== route || page.query?.run !== run) throw Error('校准页发生变化')
    },
    capture: async () => Buffer.from(await mp.screenshot(), 'base64'),
    onPoint: entry => current.points.push(entry)
  })
  let service, remote
  const save = () => writeFileSync(join(output, 'result.json'), JSON.stringify(report, null, 2) + '\n')
  try {
    service = await serveScreen(screen)
    remote = await RemoteDevice.connect(service)
    const fill = remote.actionSpace().find(action => action.name === 'Fill')
    const tap = p => remote.inputPrimitives.pointer.tap(p)
    async function observe(label) {
      const { screenshot } = await remote.captureScreenshotWithSize()
      const data = Buffer.from(screenshot.split(',').at(-1), 'base64')
      writeFileSync(join(output, current.label + '-' + label + '.png'), data)
      return PNG.sync.read(data)
    }
    for (const label of cases) {
      const [variant, option] = label.split('-')
      route = 'pages/' + variant
      run = randomUUID()
      const pad = randomInt(5, 84)
      current = { label, pad, points: [], passed: false }
      report.cases.push(current)
      await mp.callWxMethod('reLaunch', { url: '/' + route + '?run=' + run + '&pad=' + pad })
      await wait(1250)
      const page = await mp.currentPage()
      assert.equal(page.query?.run, run)
      const state = async () => {
        const { events, hits, status, run: marker } = await page.data()
        assert.equal(marker, run)
        return { events, hits, status }
      }
      const start = await observe('start')
      if (variant === 'modal') {
        const bg = find(start, 'behind')
        bg.y = find(start, 'go').y + Math.round(start.width * 0.19)
        await tap(find(start, 'go'))
        await wait(350)
        const shown = await observe('shown')
        assert.ok(modalButtons(shown))
        await tap(bg)
        const masked = await observe('masked')
        current.masked = await state()
        assert.deepEqual(current.masked.events, [['open']])
        const buttons = modalButtons(masked)
        assert.ok(buttons)
        await tap(buttons[option])
        const closed = await observe('closed')
        current.closed = await state()
        assert.equal(modalButtons(closed), null)
        assert.equal(current.closed.hits, 0)
        assert.deepEqual(current.closed.events, [['open'], ['done', option === 'confirm' ? 'confirmed' : 'cancelled']])
        await tap(bg)
        await observe('control')
        current.control = await state()
        assert.equal(current.control.hits, 1)
      } else if (variant === 'shield') {
        for (const name of ['first', 'second', 'go']) assert.throws(() => find(start, name), /无法唯一定位/)
      } else if (variant === 'checkout') {
        await tap(find(start, 'go'))
        const mock = await observe('mock')
        await tap(find(mock, 'cancel'))
        await observe('cancelled')
        current.result = await state()
        assert.deepEqual(current.result.events, [['open'], ['mock-cancel']])
      } else {
        const fields = [['first', 'title', '工资收入'], ['second', 'amount', '123.45']]
        if (option === 'reverse') fields.reverse()
        let image = start
        for (const [name, , value] of fields) {
          const { x, y } = find(image, name)
          await fill.call({ field: { center: [x, y], rect: { left: x-1, top: y-1, width: 2, height: 2 } }, value })
          image = await observe(name)
        }
        await tap(find(image, 'go'))
        await observe('submit')
        current.result = await state()
        const expected = fields.flatMap(([, field, value]) =>
          [['focus', field, ''], ['input', field, value], ['blur', field, value]])
        assert.deepEqual(current.result.events, [...expected, ['submit', true, '工资收入', '123.45']])
      }
      current.passed = true
      console.log(info.model, label, 'pass')
      save()
    }
  } catch (error) {
    report.error = error.message.slice(0, 350)
    throw error
  } finally {
    save()
    host.close()
    try { await remote?.destroy() }
    finally { await service?.close() }
  }
}
