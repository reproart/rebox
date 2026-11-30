// Vite `?raw` imports: the file's content as a string (bundled into the main process).
declare module '*?raw' {
  const content: string
  export default content
}

// pdf.js ships no types for its worker module; index.ts only hands it to globalThis.pdfjsWorker.
declare module 'pdfjs-dist/legacy/build/pdf.worker.mjs' {
  export const WorkerMessageHandler: unknown
}
