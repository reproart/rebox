// Vite `?raw` imports: the file's content as a string (bundled into the main process).
declare module '*?raw' {
  const content: string
  export default content
}
