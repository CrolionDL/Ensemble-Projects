import { mergeConfig } from 'vitest/config'
import base from '../../vitest.config'

/** Writes the demo projects: `DEMO_VAULT=/path/to/vault pnpm demo`. Never overwrites a note. */
const config = mergeConfig(base, {})
config.test = { ...config.test, include: ['test/demo/*.demo.ts'] }
export default config
