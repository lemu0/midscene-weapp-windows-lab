import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function prepare(project, title, appid) {
  mkdirSync(join(project, 'pages'), { recursive: true })
  const save = (path, value) => writeFileSync(join(project, path), value)
  save('project.config.json', JSON.stringify({
    appid, projectname: title, compileType: 'miniprogram', setting: { es6: true, urlCheck: true }
  }))
  save('app.js', 'App({})')
  const pages = ['entry', 'text', 'area', 'embed', 'hold', 'shield', 'modal', 'checkout']
  save('app.json', JSON.stringify({
    pages: pages.map(p => 'pages/' + p),
    window: { navigationBarTitleText: title, navigationBarBackgroundColor: '#f1f5ff' }
  }))
  for (const p of pages) {
    save('pages/' + p + '.json', '{}')
    for (const ext of ['js', 'wxml', 'wxss']) {
      copyFileSync(join(import.meta.dirname, 'sample.' + ext), join(project, 'pages/' + p + '.' + ext))
    }
  }
}
