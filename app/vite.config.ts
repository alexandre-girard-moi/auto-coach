import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      // Lock-screen notification of the guided climb (Raté / Réussi buttons).
      workbox: { importScripts: ['climb-sw.js'] },
      manifest: {
        name: 'Auto Coach Bloc',
        short_name: 'Coach Bloc',
        description: 'Coach de préparation physique pour l’escalade de bloc',
        lang: 'fr',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#f5f4f0',
        theme_color: '#d9622b',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      },
    }),
  ],
})
