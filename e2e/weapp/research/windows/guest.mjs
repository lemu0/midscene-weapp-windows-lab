import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { PNG } from 'pngjs'
import { RemoteDevice } from '@midscene/connect'
import { serveScreen } from '../../device.mjs'
import { connectWindow, visionScreen } from '../vision/host.mjs'

// Guest builds may render despite the official automation endpoint rejecting the AppID.
// The only feedback channel here is the rendered test page.
export function markGuest(project) {
  const base = join(project,'pages/entry')
  const js = readFileSync(base+'.js','utf8')
    .replace('onLoad({ run, pad }) {',`onLoad({ run, pad, reverse }) {
      this.reverse = reverse === '1'
      this.guest = !run`)
    .replace('  record(e) {',`  next() {
      if (this.data.receipt !== 'ok') return
      if (this.reverse) this.setData({variant:'modal',status:'',receipt:''})
      else wx.redirectTo({url:'/pages/entry?reverse=1'})
    },
    record(e) {`)
    .replace("    this.data.events.push(['submit'",`    if (this.guest) {
      const fields = this.reverse ? ['amount','title'] : ['title','amount']
      const expected = fields.map(f => ['focus','input','blur'].map(k=>k+' '+f).join('|')).join('|')
      const sequence = this.data.events.map(e=>e[0]+' '+e[1]).join('|')
      this.setData({receipt:valid && sequence===expected ? 'ok' : valid ? 'partial' : 'invalid'})
    }
    this.data.events.push(['submit'`)
    .replace('this.setData({ hits: this.data.hits + 1 })',`this.setData({hits:this.data.hits+1,receipt:this.data.hits===0 && this.data.status==='cancelled' ? 'control' : 'unexpected'})`)
    .replace('this.setData({ status })',`this.setData({status,receipt:this.data.hits===0 ? status : 'unexpected'})`)
  writeFileSync(base+'.js',js)
  const wxml=readFileSync(base+'.wxml','utf8').replace('    <view class="under"', '    <view class="under" style="height:290px"')
  const markers = {ok:'#bb472a',partial:'#a000d1',invalid:'#ff9600',confirmed:'#6850cb',cancelled:'#12899c',control:'#cc2055'}
  writeFileSync(base+'.wxml', wxml+Object.entries(markers).map(([key,color])=>
    `<view wx:if="{{receipt === '${key}'}}" style="background:${color};height:48px;margin:4px 26px;color:white" bindtap="next">${key}</view>`).join('\n'))
}

const colors = {first:[19,122,186],second:[167,75,128],go:[2,135,93],ok:[187,71,42],partial:[160,0,209],
  invalid:[255,150,0],confirmed:[104,80,203],cancelled:[18,137,156],control:[204,32,85]}
function marker({width,height,data},key) {
  const [r,g,b]=colors[key]
  // Find the two horizontal edges of a thin outline, or a filled band.
  let top, bottom, left=width, right=0
  for(let y=Math.floor(height*.12);y<height*.94;y++) {
    let count=0, start=width, end=0
    for(let x=0;x<width;x++) {
      const i=4*(y*width+x)
      if(Math.abs(data[i]-r)>18 || Math.abs(data[i+1]-g)>16 || Math.abs(data[i+2]-b)>16) continue
      count++; start=Math.min(start,x);end=x
    }
    if(count<width*.18)continue
    if(top===undefined)top=y
    bottom=y
    left=Math.min(left,start)
    right=Math.max(right,end)
  }
  if(top===undefined || bottom-top<10 || bottom-top>height*.18 || right-left<width*.25)return null
  return {x:Math.round((left+right)/2),y:Math.round((top+bottom)/2),width:right-left}
}
function dialog(img,button) {
  const {width,height,data}=img
  if(marker(img,'go'))return null
  const x=button.x, radius=Math.round(button.width*.33)
  let top,bottom
  for(let y=Math.round(height*.22);y<height*.8;y++){
    let white=0
    for(let j=x-radius;j<=x+radius;j++){
      const i=4*(y*width+j)
      if(Math.min(data[i],data[i+1],data[i+2])>=236)white++
    }
    if(white<radius*1.35)continue
    if(top===undefined)top=y
    bottom=y
  }
  if(top===undefined||bottom-top<button.width*.27||bottom-top>button.width*.8||top<=button.y)return null
  return {x,y:Math.round(bottom-(bottom-top)*.15)}
}
function systemInput(win, report) {
  if(process.env.RUNNER_ENVIRONMENT!=='github-hosted' || process.platform!=='win32') throw Error('Hosted Windows only')
  let point
  async function invoke(mode){
    const {x,y}=point
    const [w,h]=report.dimensions
    report.dispatch=mode
    try {
      const fresh=await win.snapshot()
      if(fresh.scale!==1 || fresh.width!==w || fresh.height!==h) throw Error('geometry changed')
      writeFileSync('frame-local.png',PNG.sync.write({width:w,height:h,data:fresh.image}))
      const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-File',join(import.meta.dirname,'pointer.ps1'),
        String(w),String(h),String(Math.round(x)),String(Math.round(y)),mode],{windowsHide:true,timeout:12000})
      report.match=stdout.match(/offset=\d+ error=\d+ title=\w+/)?.[0]
      report.dispatch=mode+'-ok'
    } catch (error) {
      report.match=String(error.stdout).match(/offset=\d+ error=\d+ title=\w+/)?.[0]
      report.inputError=error.code
      report.size=String(error.stdout).match(/size=\d+x\d+/)?.[0]
      report.inputLine=String(error.stderr).match(/pointer.ps1:(\d+)/)?.[1]
      throw Error('Windows test input stopped')
    }
  }
  return {
    snapshot:()=>win.snapshot(),
    async click(x,y){point={x,y};await invoke('click')},
    async insert(text){
      if(text!=='工资收入' && text!=='123.45') throw Error('Fixture input only')
      await invoke(text==='工资收入'?'title':'amount')
    }
  }
}

export async function guestForm(port,title,project,report) {
  const win=await connectWindow(port,title,project,{directClick:true,onDispatch:phase=>{report.dispatch=phase}})
  let service, remote
  try {
    await win.activate()
    const screen=visionScreen({
      host:systemInput(win,report),check:async()=>{}, // snapshot checks both the exact project and the target ID
      capture:async()=>{
        const image=await win.snapshot()
        report.dimensions=[image.width/image.scale,image.height/image.scale]
        return PNG.sync.write({width:image.width,height:image.height,data:image.image})
      }
    })
    service=await serveScreen(screen)
    remote=await RemoteDevice.connect(service)
    const capture=async()=>{
      const {screenshot}=await remote.captureScreenshotWithSize()
      return PNG.sync.read(Buffer.from(screenshot.split(',').at(-1),'base64'))
    }
    const tap=({x,y})=>remote.inputPrimitives.pointer.tap({x,y})
    const fill=remote.actionSpace().find(a=>a.name==='Fill')
    const until=async (detect,seconds=7)=>{
      const end=Date.now()+seconds*1000
      do {
        const img=await capture()
        const target=detect(img)
        if(target)return target
        await wait(450)
      } while(Date.now()<end)
      throw Error('No matching frame')
    }
    report.passed=[]
    for(const reverse of [false,true]){
      report.step=reverse?'reverse':'forward'
      let frame=await until(img=>{

        const [a,b,c]=['first','second','go'].map(k=>marker(img,k))
        report.form=[a,b,c]
        return a && b && c && a.y<b.y && b.y<c.y && !marker(img,'ok') && img
      },reverse?10:55)
      const fields=[['first','工资收入'],['second','123.45']]
      if(reverse)fields.reverse()
      if (!reverse) {
        await wait(6000)
        await win.activate()
        frame=await capture()
      }
      for(const [key,value] of fields){
        report.action=key
        const {x,y}=marker(frame,key)
        await fill.call({field:{center:[x,y],rect:{left:x-1,top:y-1,width:2,height:2}},value})
        frame=await capture()
      }
      report.action='submit'
      await tap(marker(frame,'go'))
      const next=await until(img=>{
        report.receipt=['ok','partial','invalid'].find(k=>marker(img,k))
        return report.receipt==='ok' && marker(img,'ok')
      })
      report.passed.push(report.step)
      await tap(next)
    }
    let background
    for(const variant of ['confirmed','cancelled']){
      report.step=variant
      const go=await until(img=>!marker(img,'first') && marker(img,'go'))
      await tap(go)
      const locate=img=>dialog(img,go)
      const popup=await until(locate)
      report.modal=popup
      background={x:go.x,y:Math.round(go.y+go.width*.22)}
      if(background.y>=popup.y-go.width*.55)throw Error('Ambiguous backdrop')
      await tap(background)
      const center=await until(locate)
      await tap({x:Math.round(center.x+go.width*(variant==='confirmed'?.23:-.23)),y:center.y})
      await until(img=>marker(img,variant))
      report.passed.push(variant)
    }
    report.step='uncovered'
    await tap(background)
    await until(img=>marker(img,'control'))
    report.passed.push(report.step)
    return 'VISUAL_VERIFIED'
  } finally {
    win.close()
    try { await remote?.destroy() }
    finally { await service?.close() }
  }
}
