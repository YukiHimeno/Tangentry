import { Hct, hexFromArgb, SchemeContent, SchemeExpressive, SchemeFidelity, SchemeFruitSalad, SchemeMonochrome, SchemeNeutral, SchemeRainbow, SchemeTonalSpot, SchemeVibrant } from '@material/material-color-utilities'
import { createAppearancePreference } from '../../shared/preferences/appearancePreference'

export const themeStyles = {
  tonalSpot: ['柔和', SchemeTonalSpot], vibrant: ['鲜明', SchemeVibrant], content: ['内容', SchemeContent],
  expressive: ['表现', SchemeExpressive], rainbow: ['彩虹', SchemeRainbow], fruitSalad: ['水果', SchemeFruitSalad],
  monochrome: ['单色', SchemeMonochrome], neutral: ['中性', SchemeNeutral], fidelity: ['忠实', SchemeFidelity],
} as const
export type ThemeStyle = keyof typeof themeStyles
export type ThemeStyleSettings = { hue: number; style: ThemeStyle; spec: '2021' | '2025'; reduceMotion: boolean }
export const defaultThemeStyle: ThemeStyleSettings = { hue: 220, style: 'expressive', spec: '2025', reduceMotion: false }

export function validateThemeStyle(value: unknown): ThemeStyleSettings {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<ThemeStyleSettings>
  return {
    hue: typeof raw.hue === 'number' && Number.isFinite(raw.hue) ? Math.max(0, Math.min(360, Math.round(raw.hue))) : defaultThemeStyle.hue,
    style: typeof raw.style === 'string' && Object.hasOwn(themeStyles, raw.style) ? raw.style : defaultThemeStyle.style,
    spec: raw.spec === '2021' || raw.spec === '2025' ? raw.spec : defaultThemeStyle.spec,
    reduceMotion: typeof raw.reduceMotion === 'boolean' ? raw.reduceMotion : false,
  }
}

export function createThemeScheme(settings: ThemeStyleSettings, dark: boolean) {
  const Scheme = themeStyles[settings.style][1]
  return new Scheme(Hct.from(settings.hue, 60, 50), dark, 0, settings.spec)
}

export function applyThemeStyle(settings: ThemeStyleSettings, root: HTMLElement = document.documentElement) {
  const dark = root.dataset.theme === 'dark'
  const scheme = createThemeScheme(settings, dark)
  const colors: Record<string, number> = {
    canvas: scheme.surface, sidebar: scheme.surfaceContainerLow, card: scheme.surfaceContainerLowest,
    surface: scheme.surfaceContainer, raised: scheme.surfaceContainerHighest, ink: scheme.onSurface,
    muted: scheme.onSurfaceVariant, faint: scheme.onSurfaceVariant, inverse: scheme.onPrimary,
    line: scheme.outlineVariant, 'line-strong': scheme.outline, 'control-line': scheme.outline,
    action: scheme.primary, 'action-hover': settings.spec === '2025' ? scheme.primaryDim : scheme.primary, accent: scheme.primary,
    'accent-hover': settings.spec === '2025' ? scheme.primaryDim : scheme.primary, 'accent-ink': scheme.primary, danger: scheme.error,
  }
  for (const [name, color] of Object.entries(colors)) root.style.setProperty(`--${name}`, hexFromArgb(color))
  root.style.setProperty('--accent-soft', `color-mix(in srgb, ${hexFromArgb(scheme.primary)} ${dark ? 16 : 12}%, ${hexFromArgb(scheme.surface)})`)
  root.style.setProperty('--accent-line', hexFromArgb(scheme.outline))
  root.style.setProperty('--hover', `color-mix(in srgb, ${hexFromArgb(scheme.onSurface)} 8%, transparent)`)
  root.style.setProperty('--selected', `color-mix(in srgb, ${hexFromArgb(scheme.onSurface)} 12%, transparent)`)
  root.style.setProperty('--frosted', `color-mix(in srgb, ${hexFromArgb(scheme.surface)} 92%, transparent)`)
  root.style.setProperty('--frosted-line', hexFromArgb(scheme.outlineVariant))
  root.style.setProperty('--danger-soft', hexFromArgb(scheme.errorContainer))
  root.dataset.motion = settings.reduceMotion ? 'reduced' : 'system'
}
const preference = createAppearancePreference({ key: 'theme_style', storageKey: 'tangentry-theme-style', validate: validateThemeStyle, apply: applyThemeStyle })
export const readInitialThemeStyle = preference.read
export function useThemeStyle() {
  const { value, change } = preference.usePreference()
  return { settings: value, change, reset: () => change(defaultThemeStyle) }
}
export function observeThemeMode() {
  const root = document.documentElement
  const observer = new MutationObserver(() => applyThemeStyle(preference.read(), root))
  observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
  return () => observer.disconnect()
}
