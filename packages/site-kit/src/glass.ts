// Glasmotorn för sajten. Här är @booqy/brand ett riktigt workspace-beroende; den fristående
// site-kit-repon pekar i stället på src/vendor/brand med relativ sökväg (se sync-check ALLOWED).
export { installLiquidGlass } from '@booqy/brand'
export type { GlassRegistryEntry, GlassVariant, LiquidGlass, LiquidGlassOptions } from '@booqy/brand'
