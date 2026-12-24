import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        assetFileNames: ({ names }) => names?.includes('eng.traineddata.gz')
          ? 'assets/ocr-[hash]/eng.traineddata.gz'
          : 'assets/[name]-[hash][extname]',
      },
    },
  },
  plugins: [react(), tailwindcss()],
})
