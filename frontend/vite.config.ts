import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  css: {
    postcss: {
      plugins: [{
        postcssPlugin: 'stable-font-display',
        AtRule: {
          'font-face': (rule) => {
            const appFont = rule.nodes?.some(
              node => node.type === 'decl' && node.prop === 'font-family' &&
                /^(?:['"])?(?:Manrope|Cormorant Garamond) Variable(?:['"])?$/.test(node.value),
            )
            if (!appFont) return
            // Если шрифт не успел к первому кадру, оставляем системный до следующего открытия.
            rule.walkDecls('font-display', declaration => {
              declaration.value = 'optional'
            })
          },
        },
      }],
    },
  },
  server: {
    host: true,
    // Мини-аппу тестируют через туннель (ngrok/cloudflared) — разрешаем любые хосты.
    allowedHosts: true,
  },
})
