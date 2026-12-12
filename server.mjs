import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chapters, exercises } from './course.mjs'
import { checkProof, getLeanVersion, warmupLean, closeLean, leanReady } from './lean-engine.mjs'

const desktop = process.argv.includes('--desktop')
const appId = createHash('sha256').update('LeanQuest-2:' + import.meta.url).digest('hex')
let port = Number(process.env.PORT || 5317)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('无效的端口')
const base = () => `http://127.0.0.1:${port}`
const sessions = new Set()
let idleTimer, stopping = false
function stopWhenIdle(ms) {
  clearTimeout(idleTimer)
  if (!sessions.size && desktop && !stopping) idleTimer = setTimeout(shutdown, ms)
}
function openSession(req, res) {
  if (!desktop || req.headers['sec-fetch-site'] !== 'same-origin' ||
      req.headers.accept !== 'text/event-stream') return json(res, 403, { error:'无法建立会话' })
  clearTimeout(idleTimer)
  sessions.add(res)
  res.writeHead(200, { 'Content-Type':'text/event-stream' })
  res.write(': connected\n\n')
  const heartbeat = setInterval(() => res.write(': connected\n\n'), 20000)
  res.once('close', () => {
    clearInterval(heartbeat)
    sessions.delete(res)
    stopWhenIdle(12000)
  })
}
const mime = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', png: 'image/png', svg: 'image/svg+xml'
}
const health = { state: 'starting', version: null }
async function prepare() {
  try {
    const version = getLeanVersion().then(v => { health.version = v })
    await Promise.all([version, warmupLean()])
    health.state = 'ready'
  } catch (error) {
    console.error('Lean 启动失败', error)
    health.state = 'error'
  }
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  const host = req.headers.host
  if ((host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) ||
      (req.headers.origin && req.headers.origin !== 'http://' + host)) {
    return json(res, 403, { error: '仅允许本机同源请求' })
  }
  const path = req.url.split('?')[0]
  try {
    if (req.method === 'GET') {
      if (path === '/api/session') return openSession(req, res)
      if (path === '/api/status') return json(res, 200, {
        appId, desktop,
        version: health.version,
        state: leanReady() ? 'ready' : health.state === 'starting' ? 'starting' : 'error'
      })
      if (path === '/api/course') return json(res, 200, chapters)
      const file = path === '/' ? '/index.html' : path
      if (/^\/[\w-]+\.(html|css|js|png|svg)$/.test(file)) {
        const data = await readFile(new URL('./public' + file, import.meta.url))
        const media = /\.(png|svg)$/.test(file)
        res.writeHead(200, { 'Content-Type': mime[file.split('.').pop()],
          'Cache-Control': media ? 'private, max-age=3600' : 'no-cache' })
        return res.end(data)
      }
    }
    if (req.method === 'POST' && path === '/api/check') {
      if (req.headers['content-type']?.split(';')[0] !== 'application/json' ||
          req.headers['x-lean-quest'] !== '1' ||
          (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) {
        return json(res, 403, { error: '请从游戏页面提交证明' })
      }
      let size = 0
      const chunks = []
      for await (const chunk of req) {
        size += chunk.length
        if (size > 32768) return json(res, 413, { error: '提交过长，请缩短证明。' })
        chunks.push(chunk)
      }
      let body
      try { body = JSON.parse(Buffer.concat(chunks).toString()) } catch {}
      const exercise = exercises.get(body?.id)
      if (!exercise || typeof body.proof !== 'string') return json(res, 400, { error: '关卡编号或证明格式错误' })
      try {
        const result = await checkProof(exercise, body.proof)
        return json(res, 200, result)
      } catch (e) {
        console.error('Lean', e.message)
        return json(res, 503, { error: e.message || '检查失败，请重试。' })
      }
    }
    json(res, 404, { error: '没有此页面' })
  } catch (err) {
    if (!res.headersSent) json(res, err.code === 'ENOENT' ? 404 : 500, { error: '无法读取请求的内容。' })
  }
})
server.requestTimeout = 15000
const openRequested = process.argv.includes('--open') && process.platform === 'win32'
function openBrowser() {
  spawn('explorer.exe', [base()], { windowsHide: true }).on('error', () => console.log(base()))
}
function announce() {
  if (desktop) console.log(`LEANQUEST_URL=${base()}`)
  else console.log(`Lean Quest · 请在浏览器打开 ${base()}  （按 Ctrl+C 退出）`)
  if (openRequested) openBrowser()
}
let remaining = 20
server.on('error', async err => {
  // Windows can report a reserved or exclusively-bound port as EACCES.
  if (err.code === 'EADDRINUSE' || err.code === 'EACCES') {
    if (openRequested || desktop) {
      try {
        const res = await fetch(base() + '/api/status', { redirect: 'error', signal: AbortSignal.timeout(1200) })
        if (res.ok && res.headers.get('content-type')?.startsWith('application/json')) {
          const status = await res.json()
          if (status.appId === appId && status.desktop === desktop) return announce()
        }
      } catch {}
      if (remaining-- > 0 && port < 65535) {
        server.listen(++port, '127.0.0.1')
        return
      }
    }
    console.error(`无法使用端口 ${port}。请检查运行中的游戏或指定其他端口。`)
  } else console.error(err.message)
  process.exitCode = 1
})
server.once('listening', () => {
  announce()
  void prepare()
  stopWhenIdle(120000)
})
server.listen(port, '127.0.0.1')
function shutdown() {
  stopping = true
  closeLean()
  server.close()
  for (const res of sessions) res.end()
  clearTimeout(idleTimer)
  server.closeAllConnections()
}
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, shutdown)
