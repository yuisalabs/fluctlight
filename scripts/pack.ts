import { copyFileSync, readFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))

if (spawnSync('zip', ['-v']).error) {
  console.error('pack: the `zip` binary is required but was not found on PATH.')
  process.exit(1)
}

for (const target of ['chrome', 'firefox']) {
  const dir = `dist-${target}`
  const out = resolve(`xthenticator-${version}-${target}.zip`)
  copyFileSync('LICENSE', `${dir}/LICENSE`)
  rmSync(out, { force: true })
  const r = spawnSync('zip', ['-r', '-q', out, '.'], { cwd: dir, stdio: 'inherit' })
  if (r.status !== 0) process.exit(r.status ?? 1)
  console.log(out)
}
