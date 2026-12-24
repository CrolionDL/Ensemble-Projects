import { bundle, transform } from 'lightningcss'

/**
 * Makes every pixel length in the stylesheet follow the interface size setting, so the
 * sources can go on naming plain sizes. Hairlines under 3px keep their width, as do
 * lengths that cannot hold a variable: query conditions and the contents of url().
 */
export function scaleCss(css) {
  return css
    .split('\n')
    .map((line) => {
      if (/^\s*@/.test(line) || line.includes('url(')) return line
      return line.replace(/(?<![\w.#-])(-?\d*\.?\d+)px\b/g, (match, size) =>
        Math.abs(Number(size)) < 3 ? match : `calc(${size}px * var(--pm-scale, 1))`
      )
    })
    .join('\n')
}

/** Bundles a stylesheet with its imports, scaled. Scaling reads whole lines, so minifying comes last. */
export function bundleScaled(filename, minify) {
  const scaled = Buffer.from(scaleCss(bundle({ filename }).code.toString()))
  return minify ? transform({ filename, code: scaled, minify }).code : scaled
}
