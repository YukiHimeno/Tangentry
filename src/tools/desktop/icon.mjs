import { deflateSync } from 'node:zlib'

// Rasterize the favicon's stroked mark as a 1024px PNG, without an icon dependency.
export function iconPNG() {
  function crc32(buffer) {
    let crc = 0xffffffff
    for (const byte of buffer) {
      crc ^= byte
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
    return (crc ^ 0xffffffff) >>> 0
  }
  function chunk(type, data) {
    const name = Buffer.from(type)
    const size = Buffer.alloc(4)
    size.writeUInt32BE(data.length)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([name, data])))
    return Buffer.concat([size, name, data, crc])
  }
  const size = 1024
  const pixels = Buffer.alloc(size * (1 + size * 4))
  // Same square frame and terminal prompt as web/public/favicon.svg, in its 64-unit grid.
  // The prompt polygon includes the SVG stroke's square caps and miter join.
  const bevel = 3.5 / Math.sqrt(2)
  const prompt = [[19, 22 - bevel], [29 + bevel, 32], [19, 42 + bevel],
    [19 - bevel, 42], [29 - bevel, 32], [19 - bevel, 22]]
  const coverage = distance => Math.max(0, Math.min(1, 0.5 - distance * 16))
  const rectangle = (x, y, left, top, right, bottom) =>
    Math.max(left - x, x - right, top - y, y - bottom)
  const polygonDistance = (x, y) => {
    let inside = false, distance = Infinity
    for (let i = 0, j = prompt.length - 1; i < prompt.length; j = i++) {
      const [ax, ay] = prompt[j], [bx, by] = prompt[i]
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside
      const dx = bx - ax, dy = by - ay
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)))
      distance = Math.min(distance, Math.hypot(x - ax - t * dx, y - ay - t * dy))
    }
    return inside ? -distance : distance
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sx = (x + 0.5) / 16, sy = (y + 0.5) / 16
      const frame = coverage(Math.max(rectangle(sx, sy, 5, 5, 59, 59), -rectangle(sx, sy, 7, 7, 57, 57)))
      const mark = coverage(Math.min(polygonDistance(sx, sy), rectangle(sx, sy, 33.25, 40.25, 47.75, 43.75)))
      const offset = y * (1 + size * 4) + 1 + x * 4
      pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = Math.round(23 + frame * 62 + mark * 232)
      pixels[offset + 3] = 255
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0)),
  ])
}
