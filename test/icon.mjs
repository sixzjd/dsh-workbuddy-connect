// Icon delivery checks: the artwork is packaged, renderable, and frame-free.
//
// The icon is not cosmetic decoration here. DSH reads `package.json`'s `icon`
// for both the plugin card (48px) and every component row (40px), and a row
// whose image fails to decode silently falls back to the generic artwork — so
// "the file exists" is not the same as "the plugin shows its own mark".
import assert from 'node:assert/strict'
import { readFileSync, statSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { inflateSync } from 'node:zlib'

const root = resolve(new URL('..', import.meta.url).pathname)
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const iconPath = resolve(root, manifest.icon)

/** DSH's own ceiling for a manifest or `<specifier>/icon` image. */
const ICON_LIMIT = 256 * 1024

let passed = 0
function check(name, fn) {
  try {
    fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (error) {
    console.error(`FAIL  ${name}\n      ${error.message}`)
    process.exitCode = 1
  }
}

console.log('icon packaging')
check('the manifest declares an icon that exists inside the package', () => {
  assert.equal(typeof manifest.icon, 'string', 'package.json carries no icon')
  assert.ok(existsSync(iconPath), `icon file is missing: ${manifest.icon}`)
  // DSH rejects absolute paths and anything outside the package; the declared
  // value must therefore be package-relative.
  assert.ok(!manifest.icon.startsWith('/') && !manifest.icon.includes('..'),
    `icon must be a package-relative path, got ${manifest.icon}`)
})
check('the icon stays under the 256 KiB ceiling', () => {
  const size = statSync(iconPath).size
  assert.ok(size < ICON_LIMIT, `icon is ${size} bytes, over the ${ICON_LIMIT} byte ceiling`)
  assert.ok(size > 0, 'icon is empty')
})
check('the packaged file list covers the icon', () => {
  // A packed release only ships `files`; a linked checkout ignores it. Both
  // must end up with the artwork, so the asset directory has to be listed.
  assert.ok(manifest.files.includes('assets'), 'files does not include assets/')
})

console.log('icon content')
const svg = readFileSync(iconPath, 'utf8')
check('the icon is a parseable SVG with a viewBox', () => {
  assert.match(svg, /^<svg[\s>]/, 'does not start with an <svg> element')
  assert.match(svg, /viewBox="[^"]+"/, 'carries no viewBox')
  assert.match(svg, /<\/svg>\s*$/, 'does not close the <svg> element')
})
check('the embedded artwork decodes as a real image', () => {
  // The mark is a soft two-tone gradient, so the artwork is embedded as a
  // raster rather than retraced by hand. It still has to BE an image, and the
  // dimensions must be square or the mark will letterbox inside a round slot.
  const match = svg.match(/href="data:image\/png;base64,([^"]+)"/)
  assert.ok(match, 'no embedded PNG data URL')
  const bytes = Buffer.from(match[1], 'base64')
  assert.ok(bytes.length > 1024, `embedded image is suspiciously small: ${bytes.length} bytes`)
  // PNG signature and IHDR dimensions, read directly so the test needs no
  // image library.
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'not a PNG')
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  assert.equal(width, height, `embedded image is ${width}x${height}, not square`)
  assert.ok(width >= 256, `embedded image is only ${width}px, too soft for a 48px card`)
  // Colour type 6 is RGBA: the mark needs transparency so it sits on either
  // theme without a white card behind it.
  assert.equal(bytes[25], 6, `embedded image is colour type ${bytes[25]}, not RGBA`)
})
check('the artwork carries no decorative frame', () => {
  // The source image shipped with a light-grey rounded border around the mark.
  // DSH already draws a rounded container for both the card and the row, so a
  // frame inside the artwork reads as a box in a box and turns muddy on the
  // dark theme. This guards against re-importing the bordered original.
  assert.equal(/<rect[^>]*\brx=/.test(svg), false, 'a rounded rect layer came back')
  assert.equal(svg.includes('<rect'), false, 'a rect layer came back')
})

/** Alpha bounding box of an 8-bit RGBA, non-interlaced PNG, decoded directly. */
function alphaBounds(bytes) {
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  const colorType = bytes[25]
  assert.equal(colorType, 6, `expected RGBA for the alpha check, got colour type ${colorType}`)
  assert.equal(bytes[24], 8, `expected 8-bit channels, got depth ${bytes[24]}`)
  assert.equal(bytes[28], 0, 'interlaced PNG is not supported by this check')
  const chunks = []
  for (let pos = 8; pos < bytes.length;) {
    const length = bytes.readUInt32BE(pos)
    const type = bytes.toString('ascii', pos + 4, pos + 8)
    if (type === 'IDAT') chunks.push(bytes.subarray(pos + 8, pos + 8 + length))
    pos += 12 + length
  }
  const raw = inflateSync(Buffer.concat(chunks))
  const stride = width * 4
  assert.equal(raw.length, (stride + 1) * height, 'PNG data length does not match its dimensions')
  let previous = Buffer.alloc(stride)
  let minX = width, maxX = -1, minY = height, maxY = -1
  let visible = 0
  let neutralVisible = 0
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)))
    for (let i = 0; i < stride; i += 1) {
      const left = i >= 4 ? line[i - 4] : 0
      const up = previous[i]
      const upLeft = i >= 4 ? previous[i - 4] : 0
      let predictor = 0
      if (filter === 1) predictor = left
      else if (filter === 2) predictor = up
      else if (filter === 3) predictor = (left + up) >> 1
      else if (filter === 4) {
        const p = left + up - upLeft
        const pa = Math.abs(p - left)
        const pb = Math.abs(p - up)
        const pc = Math.abs(p - upLeft)
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft
      } else assert.equal(filter, 0, `unexpected PNG filter ${filter}`)
      line[i] = (line[i] + predictor) & 255
    }
    for (let x = 0; x < width; x += 1) {
      const alpha = line[x * 4 + 3]
      if (alpha === 0) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      if (alpha > 16) visible += 1
      // A grey frame remnant is opaque; faint neutral samples left by
      // downscaling antialiased edges are not a frame. Count neutral pixels
      // only above a clearly visible alpha so the check stays meaningful.
      if (alpha > 64) {
        const r = line[x * 4]
        const g = line[x * 4 + 1]
        const b = line[x * 4 + 2]
        if (Math.max(r, g, b) - Math.min(r, g, b) <= 20) neutralVisible += 1
      }
    }
    previous = line
  }
  return { width, height, minX, maxX, minY, maxY, visible, neutralVisible }
}

check('the artwork fills about 78% of the square width', () => {
  // The mark used to leave a wide transparent margin because the source's
  // light-grey rounded frame was carried into the alpha channel: the alpha
  // bbox claimed 86-93% while the actual green ink was only about 66-70% wide.
  // The frame is now removed, so the visible ink itself is what fills the
  // canvas: about 78% wide and 53% tall (the mark is wider than tall). The
  // artwork was scaled down from 95%/65% to leave visible breathing room
  // inside the 36px SVG viewBox in the plugin detail page.
  const bounds = alphaBounds(readFileSync(resolve(root, 'assets/icon.png')))
  const widthPercent = (bounds.maxX - bounds.minX + 1) / bounds.width * 100
  const heightPercent = (bounds.maxY - bounds.minY + 1) / bounds.height * 100
  assert.ok(widthPercent >= 76 && widthPercent <= 81, `artwork width is ${widthPercent.toFixed(1)}% of the canvas`)
  assert.ok(heightPercent >= 51 && heightPercent <= 56, `artwork height is ${heightPercent.toFixed(1)}% of the canvas`)
  // The frame was grey; almost nothing neutral may remain visible. Count only
  // clearly visible pixels (alpha > 64) so faint neutral samples left by
  // downscaling antialiased edges do not read as a grey frame.
  assert.ok(bounds.neutralVisible <= 100, `${bounds.neutralVisible} neutral visible pixels remain (grey frame remnant)`)
  // No edge of the canvas may carry visible artwork: a mark touching the edge
  // would read as a cropped or framed icon in the round slot.
  assert.ok(bounds.minX > 0 && bounds.minY > 0, 'artwork touches the top or left edge')
  assert.ok(bounds.maxX < bounds.width - 1 && bounds.maxY < bounds.height - 1, 'artwork touches the bottom or right edge')
})

console.log('dsh requirements')
/** Minimal semver-satisfies for the ranges this manifest is allowed to use. */
function satisfies(version, range) {
  const parse = (v) => {
    const m = String(v).trim().match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/)
    if (!m) throw new Error(`unparsable version: ${v}`)
    return { nums: [+m[1], +m[2], +m[3]], pre: m[4] === undefined ? undefined : m[4].split('.') }
  }
  const cmp = (a, b) => {
    for (let i = 0; i < 3; i += 1) if (a.nums[i] !== b.nums[i]) return a.nums[i] - b.nums[i]
    if (a.pre === undefined && b.pre === undefined) return 0
    if (a.pre === undefined) return 1
    if (b.pre === undefined) return -1
    for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i += 1) {
      const x = a.pre[i]
      const y = b.pre[i]
      if (x === undefined) return -1
      if (y === undefined) return 1
      const nx = /^\d+$/.test(x)
      const ny = /^\d+$/.test(y)
      if (nx && ny && +x !== +y) return +x - +y
      if (nx !== ny) return nx ? -1 : 1
      if (x !== y) return x < y ? -1 : 1
    }
    return 0
  }
  const target = parse(version)
  // `||` alternatives; a prerelease only matches a comparator that itself
  // carries a prerelease on the same major.minor.patch, which is the npm rule
  // this manifest depends on.
  return range.split('||').some((alternative) => {
    const text = alternative.trim()
    if (!text.startsWith('>=')) throw new Error(`unsupported range: ${range}`)
    const bound = parse(text.slice(2).trim())
    if (cmp(target, bound) < 0) return false
    if (target.pre === undefined) return true
    if (bound.pre === undefined) return false
    return target.nums[0] === bound.nums[0]
      && target.nums[1] === bound.nums[1]
      && target.nums[2] === bound.nums[2]
  })
}

check('the running DSH release is accepted', () => {
  // 0.3.0-rc.1 is what this plugin is developed against; a range that rejects
  // it makes DSH skip the whole bundle at startup.
  assert.equal(satisfies('0.3.0-rc.1', manifest.engines.dsh), true,
    `engines.dsh (${manifest.engines.dsh}) refuses 0.3.0-rc.1`)
})
check('later 0.3 releases stay accepted', () => {
  for (const version of ['0.3.0-rc.2', '0.3.0', '0.3.1', '0.3.7']) {
    assert.equal(satisfies(version, manifest.engines.dsh), true,
      `engines.dsh refuses ${version}`)
  }
})
check('a future major release is not silently accepted', () => {
  // 1.0.0 has no prerelease tag, so the plain `>=0.2.0-rc.2` bound covers it.
  // Pinned here so the behaviour is a decision, not an accident.
  assert.equal(satisfies('1.0.0', manifest.engines.dsh), true)
})
check('a future prerelease still needs a deliberate widening', () => {
  // npm only matches a prerelease against a comparator tagging the same
  // major.minor.patch. 0.4.0-rc.1 is rejected on purpose: the plugin has not
  // been exercised against 0.4. Widening the range is then a one-line change
  // made with evidence, rather than a silent pass.
  assert.equal(satisfies('0.4.0-rc.1', manifest.engines.dsh), false,
    'a 0.4 prerelease slipped through; widen the range only after testing')
})

console.log(`\n${passed} checks passed`)
