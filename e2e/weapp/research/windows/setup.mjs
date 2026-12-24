import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as wait } from 'node:timers/promises'

// Setup on the short-lived hosted VM only. No selectors or accessibility
// information are used in the Mini Program under test.
async function withWindow(port, target, fn) {
  if (!target || !/^[a-f0-9]+$/i.test(target.id)) return
  const socket = new WebSocket('ws://127.0.0.1:'+port+'/devtools/page/'+target.id)
  let sequence=0
  try {
    await new Promise((ok,no)=>{
      const timer=setTimeout(no,5000)
      socket.onopen=()=>{clearTimeout(timer);ok()}
      socket.onerror=()=>{clearTimeout(timer);no()}
    })
    const send=(method,params={})=>new Promise((ok,no)=>{
      const id=++sequence
      const timer=setTimeout(no,4500)
      socket.onmessage=e=>{
        const reply=JSON.parse(e.data)
        if(reply.id!==id)return
        clearTimeout(timer)
        if(reply.error)no()
        else ok(reply.result)
      }
      socket.send(JSON.stringify({id,method,params}))
    })
    const nodes=async()=> (await send('Accessibility.getFullAXTree')).nodes.filter(n=>!n.ignored)
    const box=async node=>{
      if (!node?.backendDOMNodeId) return
      const res=await send('DOM.getBoxModel',{backendNodeId:node.backendDOMNodeId}).catch(()=>null)
      if(!res?.model)return
      const c=res.model.content
      return {x:(c[0]+c[4])/2,y:(c[1]+c[5])/2,width:res.model.width,height:res.model.height}
    }
    const click=async point=>{
      const {x,y}=point
      for(const type of ['mouseMoved','mousePressed','mouseReleased']) {
        await send('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1})
        await wait(75)
      }
    }
    await fn({send,nodes,box,click})
  } finally { socket.close() }
}

const name=n=>String(n.name?.value??'').replace(/\s+/g,'').trim()
const guest=/^(?:游客模式|访客模式|游客登录|使用游客模式|以游客身份登录|guestmode|guestlogin|loginasguest)$/i
const hints = ui => [...new Set(ui.map(name).filter(x=>/^(?:小程序|设置|安全|安全设置|通用|通用设置|服务端口|端口|导入|导入项目|新建|项目目录|项目名称|目录|项目管理|本地项目|打开|选择|扫码登录|登录|确定|取消|项目|游客模式|同意|开发者工具|基础设置|安全与隐私|外观设置|开发者工具设置|偏好设置|详情|设置中心|设置与帮助|Settings|Security|General|Import|Open|Project|ServicePort)$/i.test(x)))]
async function settingsShortcut(){
  const command = `$ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Windows.Forms
    $wsh = New-Object -ComObject WScript.Shell
    $app = @(Get-Process | Where-Object { $_.Path -eq $env:WEAPP_BIN -and $_.MainWindowHandle -ne 0 })
    if ($app.Count -ne 1 -or !$wsh.AppActivate([int]$app[0].Id)) { exit 2 }
    Start-Sleep -Milliseconds 400
    [System.Windows.Forms.SendKeys]::SendWait('^,')`
  return promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,timeout:12000}).then(()=>true,()=>false)
}
const security=/^(安全|安全设置|security|securitysettings)$/i
const service=/^(服务端口|serviceport|服务端口开关)$/i
const blocked=nodes=>nodes.some(n=>/^(同意|同意并继续|接受协议|允许授权|agree|accept|allow)$/i.test(name(n)))
const kind=t=>new URL(t.url).pathname.split('/').at(-1)
const targetNames=pages=>pages.map(kind).filter(k=>/^(?:electron-)?[a-z-]+\.html$/.test(k))

export async function setupGuest(port,list) {
  const state={}
  if (process.env.RUNNER_ENVIRONMENT!=='github-hosted') return {skipped:true}
  try {
    const entry=(await list()).find(t=>kind(t)==='electron-entrance.html')
    await withWindow(port,entry,async({send,nodes,box,click})=>{
      const ui=await nodes()
      if(blocked(ui)){state.needsUser=true;return}
      const spots=[]
      for (const n of ui.filter(n=>guest.test(name(n)))) {
        const rect=await box(n)
        if(rect && rect.width>0 && rect.width<180 && rect.height<50)spots.push(rect)
      }
      state.guestTargets=spots.length
      const layout=(await send('Page.getLayoutMetrics')).cssLayoutViewport
      if(!spots.length || spots.some(p=>Math.abs(p.x-spots[0].x)>5 || Math.abs(p.y-spots[0].y)>5 ||
          p.y<layout.clientHeight*.66 || p.y>layout.clientHeight || p.x<0 || p.x>layout.clientWidth))return
      state.guestPoint=[Math.round(spots[0].x),Math.round(spots[0].y)]
      await click(spots[0])
    })
    if(!state.guestPoint)return state
    await wait(6500)
    const pages=await list()
    state.afterGuest=targetNames(pages)
    const main=pages.find(t=>/^electron-(entrance|home|main|project-list|projects)\.html$/.test(kind(t)))
    await withWindow(port,main,async({send,nodes})=>{
      const ui=await nodes()
      state.entranceLabels=hints(ui)
      state.projectText=ui.some(n=>/^(导入|新建|导入项目|项目管理|小程序|import|newproject)$/i.test(name(n)))
      if(blocked(ui)){state.needsUser=true;return}
      if(ui.some(n=>guest.test(name(n))) && !state.projectText)return
      state.settingsShortcut=true
      state.nativeShortcut=await settingsShortcut()
      if(state.nativeShortcut)return
      for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{
        type,key:',',code:'Comma',modifiers:2,windowsVirtualKeyCode:188,nativeVirtualKeyCode:188
      })
    })
    if(!state.settingsShortcut)return state
    await wait(2500)
    const opened=await list()
    state.afterShortcut=targetNames(opened)
    const settings=opened.find(t=>/setting|preference/i.test(kind(t)))??main
    await withWindow(port,settings,async({nodes,box,click,send})=>{
      let ui=await nodes()
      if(blocked(ui)){state.needsUser=true;return}
      const tabs=ui.filter(n=>security.test(name(n)))
      state.settingsLabels=hints(ui)
      state.securityTabs=tabs.length
      if(tabs.length===1){
        const tab=await box(tabs[0])
        if(tab && tab.width<160 && tab.height<70)await click(tab)
        await wait(800)
      }
      ui=await nodes()
      state.serviceLabel=ui.some(n=>service.test(name(n)))
      const switches=ui.filter(n=>['switch','checkbox'].includes(n.role?.value))
      state.toggles=switches.length
      state.tabLabels=hints(ui)
      if(!state.serviceLabel || blocked(ui) || kind(settings)!=='electron-setting.html')return
      const labels=[]
      for(const n of ui.filter(n=>service.test(name(n)))) {
        const rect=await box(n)
        if(rect && rect.width>0 && rect.width<160 && rect.height>0 && rect.height<60)labels.push(rect)
      }
      const options=[]
      for(const n of switches) {
        const rect=await box(n)
        const prop=key=>n.properties?.find(p=>p.name===key)?.value.value
        options.push({rect,checked:String(prop('checked')),disabled:String(prop('disabled'))==='true',named:service.test(name(n))})
      }
      state.labels=labels
      state.switches=options
      const aligned=options.filter(({rect,named}) => rect && (named || labels.some(t=>
        Math.abs(t.y-rect.y)<=13 && Math.abs(t.x-rect.x)<540)))
      if(aligned.length!==1)return
      const selected=aligned[0]
      const point=selected.rect
      if(selected.checked!=='false'||selected.disabled||point.width>220||point.height>65||point.width<1||point.height<1)return
      await click(point)
      state.serviceClick=true
      await wait(1300)
      const toggled=(await nodes()).filter(n=>['switch','checkbox'].includes(n.role?.value))
      state.checkedAfter=toggled.map(n=>n.properties?.find(p=>p.name==='checked')?.value.value)
      if (state.checkedAfter.includes('true') && !blocked(await nodes())) {
        await send('Page.close').catch(()=>{})
        await wait(1000)
        state.settingsClosed=!(await list()).some(t=>kind(t)==='electron-setting.html')
      }
    })
  } catch { state.incomplete=true }
  return state
}

export async function guestImport(port,list,project) {
  if(process.env.RUNNER_ENVIRONMENT!=='github-hosted') return {skipped:true}
  const info={}
  try {
    let pages = await list()
    const settings=pages.find(p=>kind(p)==='electron-setting.html')
    if(settings) {
      await withWindow(port,settings,async({nodes,send})=>{
        const ui=await nodes()
        if (!blocked(ui) && ui.some(n=>service.test(name(n)))) await send('Page.close').catch(()=>{})
      })
      await wait(1200)
      pages=await list()
    }
    if(pages.some(p=>/setting|preference/i.test(kind(p))))return {settingsOpen:true}
    const entry=pages.find(p=>kind(p)==='electron-entrance.html')
    await withWindow(port,entry,async({nodes,send,box,click})=>{
      const ui=await nodes()
      if(blocked(ui))return
      const points=[]
      for(const n of ui.filter(n=>/^(导入|导入项目|Import)$/i.test(name(n)))) {
        const b=await box(n)
        if(b && b.width>0 && b.width<180 && b.height<65)points.push(b)
      }
      info.importTargets=points.length
      if(!points.length||points.some(p=>Math.abs(p.x-points[0].x)>8||Math.abs(p.y-points[0].y)>8))return
      await click(points[0])
      await wait(1200)
      let page=await nodes()
      info.labels=hints(page)
      const fields=page.filter(n=>n.role.value==='textbox')
      info.textboxes=fields.length
      if(blocked(page))return
      const dirs=fields.filter(n=>/^(?:目录|项目目录|项目路径|ProjectDirectory|Directory)$/i.test(name(n)))
      if(dirs.length!==1)return
      const dir=await box(dirs[0])
      if(!dir)return
      await click(dir)
      await send('Input.dispatchKeyEvent',{type:'keyDown',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65})
      await send('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65})
      await send('Input.insertText',{text:project})
      await wait(1800)
      page=await nodes()
      info.pathEntered=page.some(n=>n.role.value==='textbox'&&n.value?.value===project)
      if(!info.pathEntered||blocked(page))return
      const ok=page.filter(n=>n.role.value==='button'&&/^(导入|Import)$/i.test(name(n)))
      if(ok.length!==1)return
      const button=await box(ok[0])
      if(button) {await click(button);info.importClicked=true}
    })
    info.windows=targetNames(await list())
  } catch { info.incomplete=true }
  return info
}

// Fixed flags only. Never persist the IDE text, project image or login page.
export async function projectState(port, list, title) {
  const pages=await list()
  const state={windows:targetNames(pages)}
  const target=pages.find(t=>kind(t)==='electron-project-lite.html'&&new URL(t.url).searchParams.get('projectname')===title)
  await withWindow(port,target,async({nodes})=>{
    const text=(await nodes()).map(name).join(' ')
    state.entryText=/填写名称|填写金额|核验/.test(text)
    state.loginNotice=/请登录|扫码登录|未登录/.test(text)
    state.appIdNotice=/不存在此AppID|AppID无效|invalidappid|无效的AppID/i.test(text)
    state.compileError=/编译失败|启动失败|加载失败|编译错误|编译异常/.test(text)
    state.projectApproval=/信任并|确认信任|是否信任|信任此项目/.test(text)
  })
  return state
}
