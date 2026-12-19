import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 30,
            },
            {
              name: 'lexicon-data',
              test: /[\\/]src[\\/]engine[\\/](?:lexicon\.ts$|lexiconData[\\/])/,
              priority: 20,
            },
            {
              name: 'engine',
              test: /[\\/]src[\\/]engine[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
})
