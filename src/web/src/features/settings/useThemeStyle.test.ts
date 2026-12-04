import { describe, expect, it } from 'vitest'
import { applyThemeStyle, createThemeScheme, defaultThemeStyle, themeStyles, validateThemeStyle } from './useThemeStyle'

describe('dynamic theme', () => {
  it('generates all nine styles for both specs and light and dark', () => {
    for (const style of Object.keys(themeStyles) as (keyof typeof themeStyles)[]) {
      for (const spec of ['2021', '2025'] as const) {
        const settings = { ...defaultThemeStyle, style, spec }
        const light = createThemeScheme(settings, false)
        const dark = createThemeScheme(settings, true)
        expect(light.primary).toBeGreaterThan(0)
        expect(dark.primary).toBeGreaterThan(0)
        expect(light.surface).not.toBe(dark.surface)
      }
    }
    expect(createThemeScheme({ ...defaultThemeStyle, spec: '2021' }, false).primary).not.toBe(createThemeScheme({ ...defaultThemeStyle, spec: '2025' }, false).primary)
  })
  it('applies both specs to the semantic tokens', () => {
    const values = new Map<string, string>()
    const root = { dataset: { theme: 'light' }, style: { setProperty: (key: string, value: string) => values.set(key, value) } } as unknown as HTMLElement
    for (const spec of ['2021', '2025'] as const) {
      applyThemeStyle({ ...defaultThemeStyle, spec, reduceMotion: true }, root)
      expect(values.get('--canvas')).toMatch(/^#[0-9a-f]{6}$/)
      expect(values.get('--action')).toMatch(/^#[0-9a-f]{6}$/)
      expect(root.dataset.motion).toBe('reduced')
    }
  })
  it('validates saved preferences', () => {
    expect(validateThemeStyle({ hue: -50, style: 'invalid', spec: 'invalid', reduceMotion: true })).toEqual({ ...defaultThemeStyle, hue: 0, reduceMotion: true })
    expect(validateThemeStyle(defaultThemeStyle)).toEqual(defaultThemeStyle)
  })
})
