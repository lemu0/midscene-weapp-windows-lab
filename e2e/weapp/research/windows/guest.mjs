import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { PNG } from 'pngjs'
import { connectWindow, visionScreen } from '../vision/host.mjs'
import { find } from '../vision/recognize.mjs'

// Some IDE builds display a guest project even when cli auto refuses its AppID.
// Only the fixture shows this colour after its own submit callback validates both values.
export function markGuest(project) {
  appendFileSync(join(project, 'pages/entry.wxml'),
    '<view wx:if="{{status === \'已核验\'}}" style="background:#bb472a;height:50px;margin:0 26px;color:white">Verified</view>')
}

export async function guestForm(port, title, project, report) {
  const win = await connectWindow(port, title, project)
  try {
    const screen = visionScreen({
      host: win,
      check: async () => {}, // snapshot rechecks the exact project URL and target ID
      capture: async () => {
        const image = await win.snapshot()
        return PNG.sync.write({width:image.width, height:image.height, data:image.image})
      }
    })
    const capture = async () => PNG.sync.read(await screen.screenshot())
    let image
    for (let i=0; i<45; i++) {
      image = await capture()
      report.dimensions=[image.width,image.height]
      const points = ['first','second','go'].map(name=>{
        try { return find(image,name) } catch { return null }
      })
      if(i%10===0 || i===44 || points.every(Boolean)) {
        const pixels=[0,0,0]
        const palette=[[19,122,186],[167,75,128],[2,135,93]]
        for(let k=0;k<image.data.length;k+=4) {
          for(let j=0;j<3;j++) {
            const [r,g,b]=palette[j]
            if(Math.abs(image.data[k]-r)<16 && Math.abs(image.data[k+1]-g)<16 && Math.abs(image.data[k+2]-b)<16) pixels[j]++
          }
        }
        report[i]={found:points.map(Boolean),pixels}
      }
      if(points.every(Boolean) && points[0].y < points[1].y && points[1].y < points[2].y)break
      image = null
      await wait(1000)
    }
    if (!image) return 'NO_TEST_FORM'
    const success = frame => {
      try { return find(frame, 'cancel').y > find(frame, 'go').y }
      catch { return false }
    }
    if (success(image)) return 'STALE_FORM'
    for (const [name,value] of [['first','工资收入'],['second','123.45']]) {
      const { x, y } = find(image, name)
      await screen.actions.Fill.call({field:{center:[x,y]},value})
      image = await capture()
    }
    await screen.actions.tap(find(image,'go'))
    await wait(900)
    return success(await capture()) ? 'SUBMIT_VERIFIED' : 'NO_SUCCESS_MARKER'
  } finally { win.close() }
}
