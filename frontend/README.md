# E-Signature Portal — frontend

React 19 + Vite + Tailwind 4 with the ZF design system (`src/index.css`, from `DESIGN_SYSTEM.md`).

```
src/app/          router shell, session (auth.jsx), layout
src/components/   UI primitives (ui.jsx), PdfViewer, SignatureCanvas, OTP/PIN inputs, ReauthModal
src/features/     auth, inbox, documents, signing, profile, admin
src/lib/          api client (CSRF), formatting, status labels, PIN rules
```

`npm run dev` serves http://localhost:5173 and proxies `/api` and `/v` to the backend on :3000 (`ESIGN_API_URL` to change it). `npm run build` writes `dist/`, which the backend serves in production; pdf.js character maps, fonts and wasm decoders are copied to `dist/pdfjs/`.

See the repository README for the full setup.
