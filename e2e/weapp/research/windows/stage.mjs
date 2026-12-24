import { mkdirSync, copyFileSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'

const base = resolve(import.meta.dirname, '../../../..')
const dest = resolve(process.argv[2])
const publish = process.argv.includes('--publish')
const dir = 'e2e/weapp/research/windows'
const files = [
  'e2e/weapp/device.mjs', 'e2e/weapp/wechatide.mjs',
  ...['fixture.mjs', 'host.mjs', 'recognize.mjs', 'register.mjs', 'run.mjs',
    'sample.js', 'sample.wxml', 'sample.wxss'].map(name => 'e2e/weapp/research/vision/' + name),
  ...['control.mjs', 'entrance.mjs', 'setup.mjs', 'guest.mjs', 'ide.ps1', 'pointer.ps1', 'ide.mjs', 'report.mjs', 'package.json', 'package-lock.json']
    .map(name => dir + '/' + name)
]
if (publish) files.push('.github/workflows/weapp-windows.yml', dir + '/stage.mjs', dir + '/README.md')
mkdirSync(dest)
for (const file of files) {
  const target = join(dest, file)
  mkdirSync(dirname(target), { recursive: true })
  copyFileSync(join(base, file), target)
}
if (!publish) {
  mkdirSync(join(dest, 'evidence'))
  for (const name of ['package.json', 'package-lock.json']) copyFileSync(join(base, dir, name), join(dest, name))
}
