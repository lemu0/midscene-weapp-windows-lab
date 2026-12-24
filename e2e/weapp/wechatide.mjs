import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { PNG } from 'pngjs'

const execute = promisify(execFile)
const macCLI = '/Applications/wechatwebdevtools.app/Contents/MacOS/wechatide'
const client = 'midscene-weapp'

export function parseReply(stdout, tool) {
  let reply
  try { reply = JSON.parse(stdout) }
  catch { throw Error(tool + ' 未返回有效 JSON') }
  const { result } = reply
  if (reply.tool && reply.tool !== tool) throw Error(tool + ' 返回的工具名不匹配')
  if (result?.status === 'pending' || reply.status === 'pending') {
    throw Error(tool + ' 等待开发者工具确认，请检查任务 ' + (result?.taskId ?? reply.taskId))
  }
  if (!reply.tool || reply.ok !== true || result == null || result.success === false || ['failed', 'cancelled', 'expired'].includes(result.status)) {
    throw Error(tool + ' ' + (reply.message ?? result?.error ?? reply.reason ?? '调用失败'))
  }
  return result
}

export function createCLI(project, signal, onCall = () => {}) {
  const bin = process.env.WECHATIDE_CLI || (existsSync(macCLI) ? macCLI : 'wechatide')
  let token
  const invoke = async args => {
    try {
      const { stdout } = await execute(bin, args, { signal, timeout: 90000, maxBuffer: 4194304 })
      return stdout
    } catch (error) {
      if (error.stdout?.trim() && !error.killed && !signal.aborted) return error.stdout
      if (error.code === 'ENOENT') throw Error('找不到 wechatide，请检查 WECHATIDE_CLI')
      signal.throwIfAborted()
      throw Error('wechatide 进程失败或超时，操作结果未知')
    }
  }
  const call = async (tool, flags = {}) => {
    const args = ['-c', client, tool]
    if (tool !== 'check_wechatide_status') args.push('--project', resolve(project))
    for (const [key, value] of Object.entries(flags)) args.push('--' + key, String(value))
    if (token) args.push('--token', token)
    const started = Date.now()
    try {
      return parseReply(await invoke(args), tool)
    } finally {
      onCall({ tool, action: flags.action, ms: Date.now() - started })
    }
  }
  return {
    call,
    async check() {
      const help = await invoke(['--help'])
      const version = help.match(/\bv(\d+\.\d+\.\d+)/)?.[1]
      if (!version || !help.includes('automation_element_action') || !help.includes('simulator_screenshot')) {
        throw Error('未识别 wechatide 版本或缺少自动化命令，请检查 Nightly 版本')
      }
      const status = await call('check_wechatide_status', { 'skill-version': version })
      if (status.cliTokenRequired ?? status.tokenRequired) {
        token = process.env.WECHATIDE_CLI_TOKEN
        if (!token) throw Error('开发者工具要求 WECHATIDE_CLI_TOKEN')
      }
      if (status.loginExpired) throw Error('请在微信开发者工具完成登录')
      return { version, versionRelation: status.versionRelation }
    },
    async info() {
      return (await call('automation_runtime_info', { action: 'systemInfo' })).systemInfo.result
    },
    async capture(directory) {
      const path = resolve(directory, randomUUID() + '.png')
      try {
        const info = await call('simulator_screenshot', { path, optimize: false })
        if (resolve(info.path) !== path) throw Error('截图输出路径不匹配')
        const png = PNG.sync.read(await readFile(path))
        if (png.width !== info.imageWidth || png.height !== info.imageHeight) throw Error('截图尺寸不匹配')
        return png
      } finally {
        await rm(path, { force: true })
      }
    }
  }
}

// Limited to the demo's portrait, full-width pages with a standard title bar and no tab bar.
export function viewport(info, image) {
  const { screenWidth, screenHeight, windowWidth, windowHeight, statusBarHeight } = info
  const { width, height } = image
  if (![width, height, screenWidth, screenHeight, windowWidth, windowHeight, statusBarHeight].every(Number.isSafeInteger) ||
      width <= 0 || height <= 0 || screenWidth !== windowWidth || screenHeight <= screenWidth ||
      screenWidth <= 0 || windowHeight <= 0 || statusBarHeight < 0 ||
      screenHeight - windowHeight !== statusBarHeight + 44 ||
      Math.abs(height - width * screenHeight / screenWidth) > 3) {
    throw Error('未校准的截图与视口组合，停止操作')
  }
  const top = Math.round(height * (screenHeight - windowHeight) / screenHeight)
  return { width, height: height - top, top, windowWidth, windowHeight }
}

export function contentImage(frame, area) {
  const image = new PNG({ width: area.width, height: area.height })
  PNG.bitblt(frame, image, 0, area.top, area.width, area.height, 0, 0)
  return PNG.sync.write(image)
}

export function cssPoint({ x, y }, area) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x >= area.width || y < 0 || y >= area.height) {
    throw Error('点击越界')
  }
  return {
    x: Math.min(area.windowWidth - 1, Math.round(x * area.windowWidth / area.width)),
    y: Math.min(area.windowHeight - 1, Math.round(y * area.windowHeight / area.height))
  }
}

// Opening a window or sending a compile command does not imply a ready runtime.
export async function waitForPage(cli, page, run, signal) {
  const deadline = Date.now() + 90000
  do {
    signal.throwIfAborted()
    try {
      const { currentPage } = await cli.call('automation_runtime_info', { action: 'currentPage' })
      if (currentPage?.path && (!page || currentPage.path === page) && (!run || currentPage.query?.run === run)) return
    } catch (error) {
      if (!/waitForAutomatorReady|timeout waiting for automator/i.test(error.message)) throw error
    }
    await new Promise(resolve => setTimeout(resolve, 500))
  } while (Date.now() < deadline)
  throw Error('模拟器未进入指定页面 ' + page)
}

// The console tool can return one parsed record or newline-delimited arrays
// interleaved with grep separators. Only accept records for the current run.
export function probeEvents(raw, prefix) {
  const lines = Array.isArray(raw) ? raw : raw.split('\n').flatMap(line => {
    if (!line.trim().startsWith('[')) return []
    return JSON.parse(line)
  })
  return lines.filter(line => typeof line === 'string' && line.startsWith(prefix))
    .map(line => JSON.parse(line.slice(prefix.length)))
}
