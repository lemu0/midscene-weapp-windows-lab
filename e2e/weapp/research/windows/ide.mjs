import { setupGuest, guestImport } from './setup.mjs'
import { inspectEntrance } from './entrance.mjs'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { randomInt } from 'node:crypto'
import { prepare } from '../vision/fixture.mjs'
import { verify } from '../vision/run.mjs'
import { guestForm, markGuest } from './guest.mjs'
import sdk from 'miniprogram-automator'
import { record } from './report.mjs'

const port = Number(process.env.WEAPP_HOST_CDP_PORT)
const title = 'vision-windows-probe'
const project = resolve('fixture')
const autoPort = randomInt(21000,31000)
const info = { type: 'wechat-mini-program', passed:false, guest: true }
function checkpoint(stage) {
  info.stage = stage
  console.log(JSON.stringify(info))
}
const deadline = setTimeout(() => {
  info.timedOut = true
  record('wechat',info)
  process.exit(1)
}, 180000)
const list = async () => {
  const res = await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(3000),redirect:'error'})
  return (await res.json()).filter(t=>t.type==='page' && t.url.startsWith('file:'))
}
// Only emit fixed diagnostic codes. CLI output can contain login QR codes.
function cli(command) {
  return new Promise(resolve => {
    const timer = setTimeout(()=>resolve({code:-1,state:'TIMEOUT'}),33000)
    const child = execFile('cmd.exe',['/d','/c','cli.bat',...command],{
      cwd:dirname(process.env.WEAPP_BIN),timeout:30000,windowsHide:true,maxBuffer:4194304
    },(err,stdout,stderr)=>{
      clearTimeout(timer)
      const s=stdout+'\n'+stderr
      const loggedIn=s.match(/["']?(?:login|islogin|isloggedin)["']?\s*:\s*(true|false)/i)?.[1]
      const kind = [
        [/service port.*(disabled|not enabled|not open)|端口.*未开启|开启.*端口|open.*service port/i,'SERVICE_PORT_DISABLED'],
        [/not log(ged)?[ -]?in|login required|未登录|请.*登录|扫码登录|LOGIN_ERROR/i,'LOGIN_REQUIRED'],
        [/APPID_ERROR|不存在此 AppID|invalid appid/i,'INVALID_APPID'],
        [/token.*required|unauthorized|无权限|未授权/i,'AUTH_REQUIRED']
      ].find(([re])=>re.test(s))?.[1]
      const manual = /请手动打开工具|please manually open/i.test(s)
      const prompt = /enter y to confirm|输入\s*y\s*以确认/i.test(s)
      resolve({code:err?.code??0, state:kind??(err?.killed?'TIMEOUT':err?'FAILED':'OK'),loggedIn,prompt,manual})
    })
    child.stdin.on('error',()=>{})
    child.stdin.end()
  })
}

async function checkSkillCli() {
  const cwd=dirname(process.env.WEAPP_BIN)
  const file=['wechatide.cmd','wechatide.bat','wechatide.exe'].find(name=>existsSync(resolve(cwd,name)))
  if (!file) return { available:false }
  const run=async args=>{
    const opts={cwd,windowsHide:true,timeout:15000,maxBuffer:1048576}
    const {stdout}=await promisify(execFile)('cmd.exe',['/d','/c',file,...args],opts).catch(e=>({stdout:e.stdout??''}))
    return stdout
  }
  const ver=(await run(['--help'])).match(/\bv(\d+\.\d+\.\d+)/)?.[1]
  if(!ver)return {available:true,help:false}
  const raw=await run(['-c','midscene-weapp','check_wechatide_status','--skill-version',ver])
  let data
  try { data=JSON.parse(raw) } catch { return {available:true,version:ver,readable:false} }
  const check=data.result
  return {available:true,version:ver,ok:data.ok===true,loginExpired:typeof check?.loginExpired==='boolean'?check.loginExpired:undefined,
    needsToken:typeof check?.cliTokenRequired==='boolean'?check.cliTokenRequired:undefined,
    pending:check?.status==='pending'}
}
let mp
try {
  checkpoint('ide-renderer')
  for(let i=0;i<45;i++){
    const pages=await list().catch(()=>[])
    if(pages.length){ info.renderers=pages.length; break }
    await wait(1000)
  }
  if(!info.renderers) throw Error('No IDE renderer')
  checkpoint('cli')
  info.cli=await cli(['--help'])
  await wait(6000)
  checkpoint('entrance')
  info.entrance=await inspectEntrance(port,await list())
  if (info.entrance.guestText) {
    checkpoint('visitor-setup')
    info.setup=await setupGuest(port,list)
  }
  checkpoint('skill-cli')
  info.skillCli=await checkSkillCli()
  checkpoint('login')
  info.login=await cli(['islogin','--lang','en'])
  const windows=await list().catch(()=>[])
  info.loginPage=windows.some(t=>/login/i.test(new URL(t.url).pathname))
  info.windowKinds=windows.map(t=>new URL(t.url).pathname.split('/').at(-1))
    .filter(name=>/^(?:electron-)?[a-z-]+\.html$/.test(name))
  prepare(project,title,'touristappid')
  markGuest(project)
  checkpoint('simulator')
  info.open=await cli(['open','--project',project])
  info.auto=await cli(['auto','--project',project,'--auto-port',String(autoPort)])
  if(info.setup?.projectText && info.auto.state==='SERVICE_PORT_DISABLED' && !info.setup.needsUser) {
    info.import=await guestImport(port,list,project)
  }
  for(let i=0;i<12;i++) {
    info.projectWindow=(await list()).some(t=>new URL(t.url).searchParams.get('projectname')===title)
    if(info.projectWindow)break
    await wait(1000)
  }
  if(info.auto.state!=='OK')throw Error('Automation rejected')
  checkpoint('automator')
  mp=await sdk.connect({wsEndpoint:'ws://127.0.0.1:'+autoPort})
  for(let i=0;i<45;i++) {
    const page=await mp.currentPage().catch(()=>null)
    if(page?.path==='pages/entry') {info.pageReady=true;break}
    await wait(900)
  }
  if(!info.pageReady)throw Error('No Mini Program entry page')
  checkpoint('wechat-visual')
  const cases=['entry','entry-reverse','modal-confirm','modal-cancel']
  await verify({mp,port,title,project,output:resolve('local-only'),cases})
  info.completed=cases
  checkpoint('verified')
  info.passed=true
} catch {
  if (info.projectWindow && !info.pageReady) {
    info.guestForm = await guestForm(port,title,project).catch(()=>'BLOCKED')
  }
  process.exitCode=1
} finally {
  record('wechat',info)
  await mp?.disconnect()
  clearTimeout(deadline)
  process.exit(info.passed ? 0 : 1)
}
