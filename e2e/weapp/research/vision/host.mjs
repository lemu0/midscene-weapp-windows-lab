import { setTimeout as wait } from 'node:timers/promises'
import { PNG } from 'pngjs'
import { locatePhone, verifyPixels } from './register.mjs'

export async function connectWindow(port, title, project, options = {}) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !/^vision-[a-z0-9-]+$/.test(title)) {
    throw Error('仅允许本机校准窗口')
  }
  const address = '127.0.0.1:' + port
  async function identify() {
    const response = await fetch('http://' + address + '/json/list', {
      redirect: 'error', signal: AbortSignal.timeout(4000)
    })
    const targets = (await response.json()).filter(item => {
      if (item.type !== 'page' || !item.url.startsWith('file:')) return false
      const { pathname, searchParams } = new URL(item.url)
      return pathname.endsWith('/electron-project-lite.html') &&
        searchParams.get('projectname') === title && searchParams.get('projectpath') === project
    })
    if (targets.length !== 1 || !/^[a-f0-9]+$/i.test(targets[0].id)) throw Error('无法确认唯一的校准窗口')
    return targets[0].id
  }
  const id = await identify()
  const socket = new WebSocket('ws://' + address + '/devtools/page/' + id)
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.close(); reject(Error('连接窗口超时')) }, 6000)
    socket.onopen = () => { clearTimeout(timer); resolve() }
    socket.onerror = () => { clearTimeout(timer); reject(Error('连接窗口失败')) }
  })
  let sequence = 0
  const pending = new Map()
  socket.onmessage = e => {
    const { id, result, error } = JSON.parse(e.data)
    pending.get(id)?.(result, error)
  }
  socket.onclose = () => {
    for (const finish of pending.values()) finish(null, { message: '窗口已断开' })
  }
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(Error('窗口调用超时 ' + method))
    }, 8000)
    pending.set(id, (result, error) => {
      clearTimeout(timer)
      pending.delete(id)
      if (error) reject(Error(method + ' ' + error.message))
      else resolve(result)
    })
    socket.send(JSON.stringify({ id, method, params }))
  })
  return {
    async activate() {
      if (await identify() !== id) throw Error('窗口被替换')
      await send('Page.bringToFront')
      await wait(500)
    },
    async snapshot() {
      if (await identify() !== id) throw Error('窗口被替换')
      const { cssLayoutViewport: layout } = await send('Page.getLayoutMetrics')
      const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
      const png = PNG.sync.read(Buffer.from(data, 'base64'))
      const scale = png.width / layout.clientWidth
      if (![1, 2].includes(scale) || png.height !== scale * layout.clientHeight || layout.clientWidth > 600) {
        throw Error('只支持已校准比例的精简窗口')
      }
      return { width: png.width, height: png.height, scale, image: png.data, byteWidth: png.width * 4, bytesPerPixel: 4, rgba: true }
    },
    async click(x, y) {
      const dispatch = type => send('Input.dispatchMouseEvent', {
        type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1
      })
      if (options.directClick) {
        // Schedule release even if Chromium delays the press acknowledgement.
        const action = async type => {
          options.onDispatch?.(type)
          await dispatch(type)
          options.onDispatch?.(type + 'Ack')
        }
        await Promise.all([action('mousePressed'), wait(85).then(() => action('mouseReleased'))])
        options.onDispatch?.('complete')
        return
      }
      await dispatch('mouseMoved')
      await dispatch('mousePressed')
      try { await wait(85) }
      finally { await dispatch('mouseReleased') }
    },
    insert: text => send('Input.insertText', { text }),
    close: () => socket.close()
  }
}

// The model/client sees only simulator pixels. Locate that image inside the
// host surface before clicking, and discard the observation after one action.
export function visionScreen({ host, capture, check, onPoint = () => {} }) {
  let frame, busy = false, stopped = false
  async function exclusive(action) {
    if (busy || stopped) throw Error('设备忙或已停止')
    busy = true
    try { return await action() }
    catch (error) { stopped = true; throw error }
    finally { busy = false }
  }
  async function click({ x, y }, value) {
    if (!frame) throw Error('需要新截图')
    const png = frame
    frame = undefined
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 10 || x >= png.width - 10 ||
        y < png.height * 0.12 || y >= png.height * 0.94) throw Error('超出校准区域')
    // The simulator redraws the dim layer after an SDK screenshot. Only
    // resample the host surface. The reference and requested point stay fixed.
    let win, origin
    for (const delay of [0, 200, 400]) {
      if (delay) await wait(delay)
      await check()
      win = await host.snapshot()
      try {
        origin = locatePhone(win, png)
        verifyPixels(win, png, origin, { x, y })
        break
      } catch (error) {
        if (delay === 400) throw error
      }
    }
    const px = (origin.x + x) / win.scale
    const py = (origin.y + y) / win.scale
    onPoint({ x, y, origin, px, py })
    await host.click(px, py)
    await wait(350)
    if (value !== undefined) {
      await check()
      await host.insert(value)
      await wait(350)
    }
  }
  return {
    screenshot: () => exclusive(async () => {
      await check()
      const data = await capture()
      frame = PNG.sync.read(data)
      return data
    }),
    actions: {
      tap: point => exclusive(() => click(point)),
      Fill: {
        description: '点击合成校准表单中的空字段，再输入指定测试值',
        params: { type: 'object', properties: { field: { 'x-midscene-locate': true }, value: { type: 'string' } }, required: ['field', 'value'] },
        call: ({ field, value }) => exclusive(() => {
          if (!['工资收入', '123.45'].includes(value)) throw Error('仅允许校准数据')
          const [x, y] = field.center
          return click({ x, y }, value)
        })
      }
    }
  }
}
