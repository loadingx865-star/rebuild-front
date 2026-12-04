import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import vm from 'node:vm'

class Stream extends EventEmitter {
  destroyed = false
  writableFinished = false
  headersSent = false
  writes = []
  pipe(target) { this.target = target; return target }
  destroy() { if (!this.destroyed) { this.destroyed = true; this.emit('close') } }
  write(data) { this.writes.push(data) }
  writeHead(status) { this.status = status; this.headersSent = true }
  end(data) { this.writes.push(data); this.writableFinished = true }
  resume() {}
  setTimeout(ms, callback) { this.timeout = ms; this.onTimeout = callback }
}
const nativeRequire = createRequire(import.meta.url)
let outgoing
let respond
const transport = { request(_options, callback) { outgoing = new Stream(); respond = callback; return outgoing } }
const source = readFileSync(new URL('../server.cjs', import.meta.url), 'utf8').split('const server = http.createServer')[0]
const context = vm.createContext({
  require: (name) => ['node:http', 'node:https'].includes(name) ? transport : nativeRequire(name),
  process: { env: {} }, URL, __dirname: '/development-only',
})
vm.runInContext(source, context)
const request = () => Object.assign(new Stream(), { headers: {}, method: 'GET', url: '/api/development' })
let downstream = new Stream()
context.proxyApiRequest(request(), downstream)
downstream.destroy()
assert.equal(outgoing.destroyed, true, 'client disconnect cancels upstream HTTP request')
downstream = new Stream()
context.proxyApiRequest(request(), downstream)
let upstream = Object.assign(new Stream(), { statusCode: 200, headers: {} })
respond(upstream)
upstream.emit('error', new Error('development failure'))
assert.equal(downstream.destroyed, true)
assert.equal(outgoing.destroyed, true)
downstream = new Stream()
context.proxyApiRequest(request(), downstream)
outgoing.emit('error', new Error('must never appear in response'))
assert.equal(downstream.status, 502)
assert.equal(downstream.writes.join('').includes('must never'), false)
downstream = new Stream()
context.proxyApiRequest(request(), downstream)
upstream = Object.assign(new Stream(), { statusCode: 200, headers: {} })
respond(upstream)
downstream.end(); downstream.emit('close')
assert.equal(outgoing.destroyed, false, 'completed response does not abort healthy upstream')
let client = new Stream()
context.proxyWebSocket(request(), client, Buffer.alloc(0))
let socket = new Stream()
outgoing.emit('upgrade', { statusCode: 101, headers: {} }, socket, Buffer.alloc(0))
socket.emit('error', new Error('development reset'))
assert.equal(client.destroyed, true)
assert.equal(socket.destroyed, true)
assert.equal(outgoing.destroyed, true)
client = new Stream()
context.proxyWebSocket(request(), client, Buffer.alloc(0))
client.destroy()
socket = new Stream()
outgoing.emit('upgrade', { statusCode: 101, headers: {} }, socket, Buffer.alloc(0))
assert.equal(socket.destroyed, true, 'late upgrade cannot strand an upstream socket')
process.stdout.write('Proxy disconnect/error/late-upgrade regressions passed without opening sockets\n')
