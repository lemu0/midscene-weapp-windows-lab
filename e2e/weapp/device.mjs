import { randomUUID } from 'node:crypto'
import { defineDevice, agentOverConnectProtocol } from '@midscene/connect'
import { serveDevice } from '@midscene/connect/server'
import { contentImage, cssPoint, viewport } from './wechatide.mjs'

// The CLI provides coordinate gestures, but no selector-free keyboard primitive.
export function simulator(cli, directory, signal, limit = 24) {
  let frame
  let lastTap
  let submitted = false
  let busy = false
  let count = 0

  async function exclusive(work) {
    signal.throwIfAborted()
    if (busy) throw Error('设备忙')
    busy = true
    try { return await work() }
    finally { busy = false }
  }

  async function screenshot() {
    return exclusive(async () => {
      frame = undefined
      const info = await cli.info()
      const raw = await cli.capture(directory)
      const area = viewport(info, raw)
      const image = contentImage(raw, area)
      frame = { area, image, model: info.model }
      return image
    })
  }

  async function dispatch(action, point) {
    const result = await cli.call('automation_element_action', { action, ...point })
    if (result.mode !== 'coordinate' || result.x !== point.x || result.y !== point.y) {
      throw Error('CLI 未确认预期坐标，禁止重试')
    }
  }

  function perform(kind, from, to) {
    return exclusive(async () => {
      if (submitted || ++count > limit) throw Error('已提交或超出操作上限')
      if (!frame) throw Error('操作前需要新截图')
      const current = frame
      frame = undefined
      const start = cssPoint(from, current.area)
      const end = to && cssPoint(to, current.area)
      const info = await cli.info()
      if (info.model !== current.model || info.windowWidth !== current.area.windowWidth ||
          info.windowHeight !== current.area.windowHeight || info.screenHeight !== current.area.windowHeight + info.statusBarHeight + 44) {
        throw Error('模拟器尺寸或机型变化，请重新截图')
      }
      signal.throwIfAborted()
      if (submitted) throw Error('已提交')
      if (kind === 'swipe') {
        await dispatch('touchstart', start)
        try { await dispatch('touchmove', end) }
        finally { await dispatch('touchend', end) }
      } else {
        lastTap = { x: from.x, y: from.y, image: current.image }
        await dispatch(kind, start)
      }
    })
  }

  return {
    screenshot,
    submitted() {
      submitted = true
      return lastTap
    },
    actions: {
      tap: point => perform('tap', point),
      longPress: point => perform('longpress', point),
      swipe: (from, to) => perform('swipe', from, to)
    }
  }
}

export function serveScreen({ screenshot, actions = {} }) {
  return serveDevice(defineDevice({
    name: 'WeChat Mini Program',
    pointerType: 'touch',
    connect: () => ({ screenshot, actions })
  }), { host: '127.0.0.1', port: 0, token: randomUUID() })
}

export async function withAgent(screen, label, cycles, execute) {
  const service = await serveScreen(screen)
  try {
    const agent = await agentOverConnectProtocol({
      url: service.url, token: service.token,
      agentOptions: {
        cache: false, generateReport: true, reportFileName: label,
        replanningCycleLimit: cycles, waitAfterAction: 500
      }
    })
    try { return await execute(agent) }
    finally { await agent.destroy() }
  } finally { await service.close() }
}
