#!/usr/bin/env node
/**
 * A tiny MCP server (stdio, no dependencies) whose tool returns text and a big picture, like a floor-plan server that
 * attaches an overview image to every answer. For checking what the app sends to the model for an image result.
 *   tools: get_image  -> text + one PNG (about 120 KB, 160 KB as base64)
 *          get_two    -> text + two PNGs
 *          get_audio  -> text + an audio part
 */
const zlib = require('node:zlib')

function png(size) {
  // a noisy RGB image does not compress: a large file, as a real render is
  const raw = Buffer.alloc((size * 3 + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0
    for (let x = 0; x < size * 3; x++) raw[y * (size * 3 + 1) + 1 + x] = (Math.random() * 256) | 0
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buf) => {
    let c = 0xffffffff
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const c = Buffer.alloc(4)
    c.writeUInt32BE(crc(body))
    return Buffer.concat([len, body, c])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const picture = () => ({ type: 'image', data: png(200).toString('base64'), mimeType: 'image/png' })
const tools = [
  { name: 'get_image', description: 'Returns a text and a picture.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_two', description: 'Returns a text and two pictures.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_audio', description: 'Returns a text and an audio clip.', inputSchema: { type: 'object', properties: {} } },
]

const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`)
let buffer = ''
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let i
  while ((i = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, i).trim()
    buffer = buffer.slice(i + 1)
    if (!line) continue
    const m = JSON.parse(line)
    if (m.method === 'initialize') {
      send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'imgtest', version: '1.0.0' } } })
    } else if (m.method === 'tools/list') {
      send({ jsonrpc: '2.0', id: m.id, result: { tools } })
    } else if (m.method === 'tools/call') {
      const name = m.params.name
      const content = [{ type: 'text', text: `Plan overview for ${name}: 3 rooms, 12 walls.` }]
      if (name === 'get_image') content.push(picture())
      else if (name === 'get_two') content.push(picture(), picture())
      else if (name === 'get_audio') content.push({ type: 'audio', data: Buffer.alloc(60_000, 7).toString('base64'), mimeType: 'audio/wav' })
      send({ jsonrpc: '2.0', id: m.id, result: { content } })
    } else if (m.id !== undefined) {
      send({ jsonrpc: '2.0', id: m.id, result: {} })
    }
  }
})
