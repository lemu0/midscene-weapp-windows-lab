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
      state.projectText=ui.some(n=>/^(导入|新建|导入项目|项目管理|小程序|import|newproject)$/i.test(name(n)))
      if(blocked(ui)){state.needsUser=true;return}
      if(ui.some(n=>guest.test(name(n))) && !state.projectText)return
      state.settingsShortcut=true
      for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{
        type,key:',',code:'Comma',modifiers:2,windowsVirtualKeyCode:188,nativeVirtualKeyCode:188
      })
    })
    if(!state.settingsShortcut)return state
    await wait(2500)
    const opened=await list()
    state.afterShortcut=targetNames(opened)
    const settings=opened.find(t=>/^electron-(settings?|preferences?)\.html$/.test(kind(t)))??main
    await withWindow(port,settings,async({nodes,box,click})=>{
      let ui=await nodes()
      if(blocked(ui)){state.needsUser=true;return}
      const tabs=ui.filter(n=>security.test(name(n)))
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
      const approved=switches.filter(n=>service.test(name(n)) && n.properties?.some(p=>p.name==='checked' && p.value.value==='false'))
      if(approved.length!==1 || blocked(ui))return
      const point=await box(approved[0])
      if(!point || point.width>220 || point.height>65 || point.width<1)return
      await click(point)
      state.serviceClick=true
    })
  } catch { state.incomplete=true }
  return state
}
