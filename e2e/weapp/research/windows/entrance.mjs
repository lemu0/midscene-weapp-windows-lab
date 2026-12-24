import { PNG } from 'pngjs'

// Scope diagnostics to the official entrance page on the fresh VM.
// No clicks, login data, screenshots or accessibility strings leave this function.
export async function inspectEntrance(port,pages) {
  const entrance = pages.find(t => new URL(t.url).pathname.endsWith('/electron-entrance.html'))
  if (!entrance || !/^[a-f0-9]+$/i.test(entrance.id)) return {observed:false}
  const state = { observed:true }
  const socket = new WebSocket('ws://127.0.0.1:'+port+'/devtools/page/'+entrance.id)
  let seq = 0
  try {
    await new Promise((ok,no)=>{
      const timer=setTimeout(no,4000)
      socket.onopen=()=>{clearTimeout(timer);ok()}
      socket.onerror=()=>{clearTimeout(timer);no()}
    })
    const request = method=>new Promise((ok,no)=>{
      const id = ++seq
      const timer=setTimeout(no,9000)
      socket.onmessage=event=>{
        const response=JSON.parse(event.data)
        if(response.id!==id)return
        clearTimeout(timer)
        if(response.error)no()
        else ok(response.result)
      }
      socket.send(JSON.stringify({id,method,params:{}}))
    })
    const tree=await request('Accessibility.getFullAXTree').catch(()=>null)
    if(tree?.nodes) {
      const labels=tree.nodes.map(n=>n.name?.value).join(' ')
      state.signInText=/扫码|扫描二维码|微信登录|登录微信|scan.*code|sign in|log in/i.test(labels)
      state.guestText=/游客|访客|guest|免登录|暂不登录/i.test(labels)
      state.openProjectText=/导入项目|新建项目|import project|create project/i.test(labels)
    }
    const image = await request('Page.captureScreenshot')
    const {width,height,data}=PNG.sync.read(Buffer.from(image.data,'base64'))
    state.dimensions=[width,height]
    const tones=new Set()
    for(let i=1;i<data.length;i+=64) tones.add(data[i])
    state.nonuniform=tones.size>10
  } catch { state.incomplete=true }
  finally { socket.close() }
  return state
}
