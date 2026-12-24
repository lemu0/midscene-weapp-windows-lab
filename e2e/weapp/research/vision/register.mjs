// Locate the SDK image in the visible IDE window. Only support 1:1 physical
// pixels. Never stretch a stale frame or assume the title bar has a fixed size.
export function locatePhone(bitmap, png) {
  const { width, height, image, byteWidth, bytesPerPixel } = bitmap
  const dx = width - png.width, dy = height - png.height
  if (dx < 0 || dy < 0 || (dx + 1) * (dy + 1) > 1000000 ||
      bytesPerPixel !== 4 || byteWidth !== width * 4 || image.length !== byteWidth * height) {
    throw Error('无法匹配模拟器像素尺寸')
  }
  const samples = []
  for (let y = 65; y < png.height - 50; y += 31) {
    for (let x = 9; x < png.width - 9; x += 23) {
      samples.push([(y * width + x) * 4 + 1, png.data[(y * png.width + x) * 4 + 1]])
    }
  }
  // Only a coarse candidate. Both full-colour checks below must still pass.
  let best = samples.length * 12
  let origin
  for (let y = 0; y <= dy; y++) {
    for (let x = 0; x <= dx; x++) {
      const base = (y * width + x) * 4
      let diff = 0
      for (const [offset, green] of samples) {
        diff += Math.min(60, Math.abs(image[base + offset] - green))
        if (diff >= best) break
      }
      if (diff < best) {
        best = diff
        origin = { x, y }
      }
    }
  }
  if (!origin) throw Error('窗口与截图不符')
  // Uniform bands can have identical scores at multiple nearby offsets.
  // Refine on opposite sides of high-contrast edges before validating RGB.
  const edges = []
  for (let y = 65; y < png.height - 50; y += 2) {
    for (let x = 9; x < png.width - 9; x += 2) {
      const k = y * png.width + x
      for (const delta of [1, png.width]) {
        const a = png.data[4*k+1], b = png.data[4*(k+delta)+1]
        if (Math.abs(a-b) < 35) continue
        const i = y * width + x
        edges.push([4*i, a], [4*(i+(delta === 1 ? 1 : width)), b])
      }
    }
  }
  if (!edges.length) throw Error('无法校准无特征画面')
  const { x: x0, y: y0 } = origin
  best = Infinity
  const step = Math.max(1, Math.floor(edges.length / 1500))
  for (let y = Math.max(0, y0-31); y <= Math.min(dy, y0+31); y++) {
    for (let x = Math.max(0, x0-23); x <= Math.min(dx, x0+23); x++) {
      const base = 4 * (y*width+x) + 1
      let cost = 0
      for (let i = 0; i < edges.length && cost < best; i += step) {
        cost += Math.min(60, Math.abs(image[base+edges[i][0]]-edges[i][1]))
      }
      if (cost < best) { best = cost; origin = { x, y } }
    }
  }
  return origin
}

// BGRA desktop vs RGBA SDK. Allow a blinking caret and minor colour differences.
export function verifyPixels(bitmap, png, origin, target) {
  let bad = 0, total = 0, local = 0, nearby = 0
  for (let y = 64; y < png.height - 35; y += 3) {
    for (let x = 6; x < png.width - 6; x += 3) {
      const a = (y * png.width + x) * 4
      const b = (y + origin.y) * bitmap.byteWidth + (x + origin.x) * 4
      const changed = [0, 1, 2].some(k => Math.abs(png.data[a + k] - bitmap.image[b + (bitmap.rgba ? k : 2 - k)]) > 24)
      total++
      if (changed) bad++
      if (Math.abs(x - target.x) <= 32 && Math.abs(y - target.y) <= 32) {
        nearby++
        if (changed) local++
      }
    }
  }
  if (!nearby || bad > total * 0.012 || local > nearby * 0.06) throw Error('画面或点击区域已改变')
}

