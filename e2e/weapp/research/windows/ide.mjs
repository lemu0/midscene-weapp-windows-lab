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
const list = async () => {
  const res = await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(3000),redirect:'error'})
  return (await res.json()).filter(t=>t.type==='page' && t.url.startsWith('file:'))
}
// Only emit fixed diagnostic codes. CLI output can contain login QR codes.
function cli(command, init = false) {
  return new Promise(resolve => {
    const child = execFile('cmd.exe',['/d','/c','cli.bat',...command],{
      cwd:dirname(process.env.WEAPP_BIN),timeout:40000,windowsHide:true,maxBuffer:4194304
    },(err,stdout,stderr)=>{
      const s=stdout+'\n'+stderr
      const loggedIn=s.match(/["']?(?:login|islogin|isloggedin)["']?\s*:\s*(true|false)/i)?.[1]
      const kind = [
        [/service port.*(disabled|not enabled|not open)|端口.*未开启|开启.*端口|open.*service port/i,'SERVICE_PORT_DISABLED'],
        [/not log(ged)?[ -]?in|login required|未登录|请.*登录|扫码登录|LOGIN_ERROR/i,'LOGIN_REQUIRED'],
        [/APPID_ERROR|不存在此 AppID|invalid appid/i,'INVALID_APPID'],
        [/token.*required|unauthorized|无权限|未授权/i,'AUTH_REQUIRED']
      ].find(([re])=>re.test(s))?.[1]
      const prompt = /enter y to confirm|输入\s*y\s*以确认/i.test(s)
      resolve({code:err?.code??0, state:kind??(err?.killed?'TIMEOUT':err?'FAILED':'OK'),loggedIn,prompt})
    })
    child.stdin.on('error',()=>{})
    // Only the official CLI capability prompt on this disposable GitHub VM.
    if (init && command[0] === 'islogin' && process.env.RUNNER_ENVIRONMENT === 'github-hosted') {
      child.stdin.end('y\r\n')
    } else child.stdin.end()
  })
}
let mp
try {
  info.stage='ide-renderer'
  for(let i=0;i<45;i++){
    const pages=await list().catch(()=>[])
    if(pages.length){ info.renderers=pages.length; break }
    await wait(1000)
  }
  if(!info.renderers) throw Error('No IDE renderer')
  info.stage='cli'
  info.cli=await cli(['--help'])
  info.initialize=await cli(['islogin','--lang','en'],true)
  await wait(3500)
  info.login=await cli(['islogin','--lang','en'])
  info.loginPage=(await list()).some(t=>/login/i.test(new URL(t.url).pathname))
  prepare(project,title,'touristappid')
  markGuest(project)
  info.stage='simulator'
  info.auto=await cli(['auto','--project',project,'--auto-port',String(autoPort)])
  for(let i=0;i<12;i++) {
    info.projectWindow=(await list()).some(t=>new URL(t.url).searchParams.get('projectname')===title)
    if(info.projectWindow)break
    await wait(1000)
  }
  if(info.auto.state!=='OK')throw Error('Automation rejected')
  info.stage='automator'
  mp=await sdk.connect({wsEndpoint:'ws://127.0.0.1:'+autoPort})
  for(let i=0;i<45;i++) {
    const page=await mp.currentPage().catch(()=>null)
    if(page?.path==='pages/entry') {info.pageReady=true;break}
    await wait(900)
  }
  if(!info.pageReady)throw Error('No Mini Program entry page')
  info.stage='wechat-visual'
  const cases=['entry','entry-reverse','modal-confirm','modal-cancel']
  await verify({mp,port,title,project,output:resolve('local-only'),cases})
  info.completed=cases
  info.stage='verified'
  info.passed=true
} catch {
  if (info.projectWindow && !info.pageReady) {
    info.guestForm = await guestForm(port,title,project).catch(()=>'BLOCKED')
  }
  process.exitCode=1
} finally {
  record('wechat',info)
  await mp?.disconnect()
}
