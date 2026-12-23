
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const configDir = fileURLToPath(new URL('.', import.meta.url))
function loadLocalHttpsCertificate(): { cert: Buffer; key: Buffer } {
  const certificatePath = resolve(configDir, '.certs/localhost.pem')
  const privateKeyPath = resolve(configDir, '.certs/localhost-key.pem')

  try {
    return {
      cert: readFileSync(certificatePath),
      key: readFileSync(privateKeyPath),
    }
  } catch {
    throw new Error(
      `Trusted local HTTPS certificate missing. Follow apps/web/README.md to create ${certificatePath} and ${privateKeyPath} with mkcert.`,
    )
  }
}

export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    tailwindcss(),
  ],
  server: {
    port: 5173,
    strictPort: true,
    host: '0.0.0.0',
    ...(command === 'serve' ? { https: loadLocalHttpsCertificate() } : {}),
  },
}))
