# React + TypeScript + Vite

## Local HTTPS on Windows

EDW's local Web origin uses `https://localhost:5173` so Signature Profile
verification links use the same trusted origin. The API remains at
`http://localhost:3000`.

1. Install [mkcert](https://github.com/FiloSottile/mkcert/releases) for Windows
   and make `mkcert.exe` available on `PATH`.
2. From `apps/web`, install mkcert's local CA in the current Windows user trust
   store, then generate the localhost certificate and private key:

   ```powershell
   mkcert -install
   New-Item -ItemType Directory -Force .certs | Out-Null
   mkcert -cert-file .certs/localhost.pem -key-file .certs/localhost-key.pem localhost 127.0.0.1 ::1
   ```

   Keep `.certs/localhost-key.pem` private. `.certs/` is ignored by Git; do not
   commit either generated file. If using Firefox, restart it after CA
   installation so it reloads the trusted certificate store.
3. Set `VITE_PUBLIC_APP_URL=https://localhost:5173` in `apps/web/.env.local` and
   `SIGNATURE_PROFILE_PUBLIC_VERIFICATION_ORIGIN=https://localhost:5173` in
   `apps/api/.env`. These values must match exactly.
4. Start API and Web as usual. Vite serves HTTPS on port 5173; API stays HTTP on
   port 3000. The API's default CORS list allows both
   `http://localhost:5173` and `https://localhost:5173`. If `CORS_ORIGINS` is
   set explicitly, include both origins there to preserve existing HTTP access.

Open `https://localhost:5173`. OpenDoc's current local editor URL remains
`http://localhost:8099`; the host bridge derives and checks the exact iframe and
EDW origins, so changing EDW to HTTPS does not require relaxing origin checks.
Localhost is treated as a potentially trustworthy URL by modern browsers; if a
browser policy blocks local HTTP iframe/API traffic from HTTPS, serve that local
service over HTTPS before using it in that browser. No production origin is
specified here.

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])

```

You can also install [eslint-plugin-react-x](https://npmx.dev/package/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://npmx.dev/package/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])

```
