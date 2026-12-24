import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import electron from 'electron'
import { RemoteDevice } from '@midscene/connect'
import { PNG } from 'pngjs'
import { serveScreen } from '../../device.mjs'
import { connectWindow, visionScreen } from '../vision/host.mjs'
import { find } from '../vision/recognize.mjs'
import { record } from './report.mjs'

// This control uses only a synthetic Electron form. Never count it as a WeChat pass.
const port = 36291
const title = 'vision-electron-control'
const dir = resolve('control')
mkdirSync(dir)
writeFileSync(dir + '/electron-project-lite.html', `<!doctype html><meta charset=utf-8>
<style>body{background:white;padding:90px 18px}input,button{display:block;box-sizing:border-box;height:56px;width:100%;font-size:20px;margin-bottom:48px;border:5px solid #137aba}input+input{border-color:#a74b80}button{background:#02875d;color:white;border:none}</style>
<form><input name="title"><input name="amount"><button>Verify</button></form>
<script>
const events = []
for(const type of ['focus','input','blur']) document.addEventListener(type, e=>{
  if(e.target.name) events.push(type+' '+e.target.name)
},true)
document.addEventListener('submit', e=>{
  e.preventDefault()
  const v = new FormData(e.target)
  const valid=v.get('title')==='工资收入' && v.get('amount')==='123.45' &&
   events.join('|')==='focus title|input title|blur title|focus amount|input amount|blur amount'
  document.title=valid?'verified':'mismatch'
})
</script>`)
writeFileSync(dir + '/main.cjs', `const { app, BrowserWindow } = require('electron')
const fs = require('fs')
app.setPath('userData', require('path').join(__dirname, 'profile'))
let win
app.whenReady().then(async()=>{
  win = new BrowserWindow({width:420,height:800,show:true,autoHideMenuBar:true,webPreferences:{backgroundThrottling:false,sandbox:true,contextIsolation:true}})
  win.on('page-title-updated', (_, title)=>{ if(title==='verified') fs.writeFileSync(__dirname+'/verified','ok') })
  await win.loadFile(__dirname+'/electron-project-lite.html',{query:{projectname:'vision-electron-control',projectpath:__dirname}})
})
setTimeout(()=>app.exit(1),75000)`)
const child = spawn(electron, ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port='+port,
  '--disable-gpu', '--force-device-scale-factor=1', dir+'/main.cjs'], { stdio: 'ignore' })
const info = { type: 'electron-only', visible: true, passed: false }
let host, service, remote
try {
  info.stage = 'launch'
  for (let i=0; i<45 && child.exitCode === null; i++) {
    await wait(750)
    try { host = await connectWindow(port, title, dir); break } catch {}
  }
  if (!host) throw Error('No Electron control window')
  info.stage = 'capture'
  const screen = visionScreen({
    host,
    check: async () => { if (child.exitCode !== null) throw Error('control closed') },
    capture: async () => {
      const win = await host.snapshot()
      info.dimensions = [win.width, win.height]
      return PNG.sync.write({width:win.width,height:win.height,data:win.image})
    }
  })
  service = await serveScreen(screen)
  remote = await RemoteDevice.connect(service)
  const observe = async name => {
    const frame = await remote.captureScreenshotWithSize()
    const bytes = Buffer.from(frame.screenshot.split(',').at(-1),'base64')
    writeFileSync('evidence/control-'+name+'.png',bytes)
    return PNG.sync.read(bytes)
  }
  for (const [key,value] of [['first','工资收入'],['second','123.45']]) {
    const {x,y} = find(await observe(key),key)
    info.stage = key
    await remote.actionSpace().find(a=>a.name==='Fill').call({
      field:{center:[x,y],rect:{left:x-1,top:y-1,width:2,height:2}}, value
    })
  }
  info.stage = 'submit'
  await remote.inputPrimitives.pointer.tap(find(await observe('filled'),'go'))
  for (let i=0; i<20 && !existsSync(dir+'/verified'); i++) await wait(100)
  if (!existsSync(dir+'/verified')) throw Error('Form or focus mismatch')
  info.passed = true
  info.stage = 'verified'
} finally {
  record('electron',info)
  host?.close()
  child.kill()
  await remote?.destroy()
  await service?.close()
}
