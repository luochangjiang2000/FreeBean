// Local WKWebView transport for the subset used by D3200BrowserClient.
// Native connects, subscribes and obtains both characteristics before returning.
(() => {
  // Serialize logical requests so chunks from two recordings never interleave.
  const host = (op, args = {}) => window.webkit.messageHandlers.host.postMessage({...args, op})
  let pending = Promise.resolve()
  async function transfer(op, args) {
    if (op !== 'audio' && op !== 'save') return host(op, args)
    try {
      if (op === 'audio') {
        const parts = []
        let next = await host(op, args)
        for (;;) {
          parts.push(next.chunk)
          if (!next.more) return parts.join('')
          next = await host('read')
        }
      }
      const {id, ms, marks, base64} = args
      if (typeof base64 !== 'string' || !base64) throw new Error('Empty recording')
      const step = 512 * 1024
      let offset = 0
      for (let i = 0; i < base64.length; i += step) {
        offset = await host('write', {offset, base64:base64.slice(i, i+step)})
      }
      return await host('save', {id, ms, marks, length:offset})
    } catch (e) {
      await host('clear').catch(() => {})
      throw e
    }
  }
  Object.defineProperty(window, 'freebean', {value:Object.freeze({
    call(op, args = {}) {
      const job = pending.then(() => transfer(op, args))
      pending = job.then(() => {}, () => {})
      return job
    }
  })})
  let current
  const call = (op, args = {}) => window.webkit.messageHandlers.bean.postMessage({op, ...args})
  function wrap({session, id, name}) {
    const device = new EventTarget()
    const notify = new EventTarget()
    const server = {
      connected: true,
      connect: async () => server,
      disconnect() {
        if (!server.connected) return
        server.connected = false
        call('disconnect', {session}).catch(() => {})
      },
      async getPrimaryService(uuid) {
        if (uuid !== '020cf5da-0000-1000-8000-00805f9b34fb') throw Error('Unsupported service')
        return {async getCharacteristic(c) {
          if (c.startsWith('00008888-')) return notify
          if (!c.startsWith('00007777-')) throw Error('Unsupported characteristic')
          return {writeValueWithoutResponse(bytes) {
            return call('send', {session, data:btoa(String.fromCharCode(...bytes))})
          }}
        }}
      }
    }
    notify.startNotifications = async () => notify
    current = {
      session,
      receive(encoded) {
        if (!server.connected) return
        if (encoded === null) {
          server.connected = false
          device.dispatchEvent(new Event('gattserverdisconnected'))
          return
        }
        notify.value = new DataView(Uint8Array.from(atob(encoded), c=>c.charCodeAt(0)).buffer)
        notify.dispatchEvent(new Event('characteristicvaluechanged'))
      }
    }
    return Object.assign(device, {id, name, gatt:server})
  }
  Object.defineProperty(window, 'beanNotification', {value(session,data) {
    if (session === current?.session) current.receive(data)
  }})
  Object.defineProperty(navigator, 'bluetooth', {value:{
    async requestDevice() { return wrap(await call('select')) }
  }})
})()
