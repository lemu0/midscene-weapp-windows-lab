const colors = { first: 0x2578b8, second: 0xa74b80, go: 0x21855e, cancel: 0xbb472a, behind: 0xd4e9ff }

// Calibration pages use distinct outlines. Locate continuous coloured spans
// in the screenshot without querying the page for elements or coordinates.
export function find(image, name) {
  const { width, height, data } = image
  const rgb = colors[name]
  if (!rgb) throw Error('未知视觉目标')
  const groups = []
  let first, last
  for (let y = 0; y < height; y++) {
    let hits = 0, left = width, right = 0
    for (let x = 0; x < width; x++) {
      const k = 4 * (y * width + x)
      if (Math.abs(data[k] - (rgb >> 16)) > (name === 'behind' ? 10 : 39) ||
          Math.abs(data[k+1] - ((rgb >> 8) & 255)) > 12 ||
          Math.abs(data[k+2] - (rgb & 255)) > 12) continue
      left = Math.min(left, x)
      right = x
      hits++
    }
    if (hits < 4 || right - left < width * 0.4) continue
    if (!first || y - last > 3) {
      first = { left, right, top: y, bottom: y }
      groups.push(first)
    }
    last = y
    first.bottom = y
  }
  const candidates = groups.filter(g => g.bottom - g.top > 20)
  if (candidates.length !== 1) throw Error('无法唯一定位 ' + name)
  const { left, right, top, bottom } = candidates[0]
  return { x: Math.round((left + right)/2), y: Math.round((top + bottom)/2) }
}

// Only the known two-button wx.showModal layout on a dimmed background.
// An unknown sheet must not inherit these coordinates.
export function modalButtons({ width, height, data }) {
  let top, bottom
  for (let y = 0; y < height; y++) {
    let white = 0
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x)
      if (Math.min(data[i], data[i+1], data[i+2]) > 237) white++
    }
    if (white > width * 0.60) {
      if (top === undefined) top = y
      bottom = y
    }
  }
  if (!(top > height * 0.3 && top < height * 0.5 && bottom > height * 0.53 &&
        bottom < height * 0.7 && bottom - top > height * 0.15)) return null
  const y = Math.round(bottom - (bottom - top) * 0.15)
  return { confirm: { x: Math.round(width * 0.70), y }, cancel: { x: Math.round(width * 0.30), y } }
}
