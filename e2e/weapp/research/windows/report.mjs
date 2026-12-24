import { writeFileSync, appendFileSync } from 'node:fs'
export function record(suite, info) {
  const line = JSON.stringify({ suite, ...info })
  console.log(line)
  writeFileSync('evidence/' + suite + '.json', line + '\n')
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, '\n```json\n' + JSON.stringify(info, null, 2) + '\n```\n')
  }
}
