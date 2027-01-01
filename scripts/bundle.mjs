// A closed set of named ES modules. No npm packages or network fetches at build time.
import {readFileSync,writeFileSync} from 'node:fs'
import {Script} from 'node:vm'
import {createHash} from 'node:crypto'
const read = name => readFileSync(new URL('../ui/'+name,import.meta.url),'utf8')
const modules = ['protocol','bluetoothDiscovery','crypto','oggOpus','d3200BrowserClient','manager','main']
const parts = modules.map((name,i)=>{
  const source = read(name+'.js')
  const requires = source.replace(/^import\s*\{([^}]+)\}\s*from ['"]\.\/(\w+)\.js['"];?/gm,(_,names,dep)=>{
    if(!modules.slice(0,i).includes(dep)) throw Error('Unknown module: '+dep)
    return 'const {'+names.replaceAll(' as ',':')+'} = modules.'+dep+';'
  })
  const exports = [...source.matchAll(/^export (?:async )?(?:const|function|class) (\w+)/gm)].map(m=>m[1])
  return 'modules.'+name+' = (()=>{\n'+requires.replace(/^export /gm,'')+'\nreturn {'+exports.join(',')+'}\n})();'
})
const code='"use strict";\nconst modules = {};\n'+parts.join('\n')
new Script(code)
if(/<\/script/i.test(code)) throw Error('Unsafe inline markup')
const css=read('style.css')
if(/<\/style/i.test(css)) throw Error('Unsafe inline stylesheet')
const hash=s=>createHash('sha256').update(s.replace(/\r\n?/g,'\n')).digest('base64')
const logo=read('FreeBean.svg').trim()
if(!logo.startsWith('<svg ')||/<(?:script|foreignObject|image|style)\b|\s(?:on\w+|href|xlink:href)\s*=/i.test(logo)) throw Error('Logo must be a standalone vector')
const page=read('index.html').replace('<!--FREEBEAN_LOGO-->',()=>logo).replace('SCRIPT_HASH',hash(code)).replace('STYLE_HASH',hash(css))
  .replace('/*STYLE*/',()=>css).replace('/*JS*/',()=>code)
writeFileSync(process.argv[2],page)
