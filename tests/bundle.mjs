// Check the release page itself, not just the source template.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const page = readFileSync(process.argv[2], 'utf8')
const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1]
assert(csp && !/unsafe-|https?:|\*/.test(csp))
for (const key of ['default-src','connect-src','form-action','base-uri']) {
  assert(csp.includes(key+" 'none'"))
}
for (const kind of ['script','style']) {
  const items = [...page.matchAll(new RegExp('<'+kind+'>([\\s\\S]*?)</'+kind+'>','gi'))]
  assert.equal(items.length,1)
  const digest=createHash('sha256').update(items[0][1].replace(/\r\n?/g,'\n')).digest('base64')
  assert(csp.includes(kind+"-src 'sha256-"+digest+"'"))
}
assert(!/<(?:script|iframe|link)\b[^>]*\b(?:src|href)\s*=/i.test(page))
console.log('Packaged page: pinned scripts and styles, no network sources.')

const logo=readFileSync(new URL('../ui/FreeBean.svg',import.meta.url),'utf8').trim()
assert(page.includes(logo) && !page.includes('<!--FREEBEAN_LOGO-->'))
