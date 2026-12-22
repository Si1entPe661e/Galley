import * as pdfjsLib from 'pdfjs-dist'
;(globalThis as any).pdfjsLib = pdfjsLib
pdfjsLib.GlobalWorkerOptions.workerPort = new Worker('pdf.worker.js')
export { pdfjsLib }
