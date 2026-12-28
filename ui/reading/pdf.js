// PDF, with the viewer of Firefox. Loaded only when the first one is opened.
import './pdfjs.js'
import { getDocument, PDFDataRangeTransport, PDFWorker } from 'pdfjs-dist'
import { EventBus, PDFLinkService, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs'
import 'pdfjs-dist/web/pdf_viewer.css'

const at = name => new URL('pdf/' + name + '/', document.baseURI).href

/** `ask(again)` gives the password, or nothing. `onPage(page, pages)` and `onZoom(part)` tell where the reader is. */
globalThis.connectorPdf = async function show({ source, container, ask, onPage, onZoom, signal }) {
  const pages = document.createElement('div')
  pages.className = 'pdfViewer'
  container.append(pages)
  const transport = new PDFDataRangeTransport(source.size, null)
  transport.requestDataRange = (begin, end) => source.slice(begin, end).then(
    bytes => transport.onDataRange(begin, new Uint8Array(bytes)),
    error => { if (!signal.aborted) failed(error) })
  let failed
  const broken = new Promise((resolve, reject) => { failed = reject })
  broken.catch(() => {})
  const port = new Worker('reading/pdf-worker.js')
  const worker = PDFWorker.create({ port })
  const task = getDocument({ range: transport, worker, rangeChunkSize: 1 << 19, disableAutoFetch: true, disableStream: true,
    cMapUrl: at('cmaps'), standardFontDataUrl: at('standard_fonts'), wasmUrl: at('wasm'), iccUrl: at('iccs'), useWorkerFetch: false })
  task.onPassword = async (answer, reason) => {
    const password = await ask(reason === 2)
    if (password === undefined) task.destroy()
    else answer(password)
  }
  let viewer
  let linkService
  const size = new ResizeObserver(() => follow())
  let follow = () => {}
  signal.addEventListener('abort', () => {
    size.disconnect()
    // Without this the pages, their pictures and their listeners stay in memory after the document is closed.
    viewer?.setDocument(null)
    linkService?.setDocument(null)
    pages.remove()
    task.destroy().catch(() => {}).finally(() => port.terminate())
  }, { once: true })

  const paper = await Promise.race([task.promise, broken])
  const eventBus = new EventBus()
  linkService = new PDFLinkService({ eventBus })
  viewer = new PDFViewer({ container, viewer: pages, eventBus, linkService, abortSignal: signal })
  linkService.setViewer(viewer)
  // The scale follows the window until it is changed by hand. A page that is not in sight has no width to follow.
  let named = paper.numPages > 1 ? 'page-width' : 'page-fit'
  follow = () => { if (named && viewer.pagesCount && container.clientWidth) viewer.currentScaleValue = named }
  eventBus.on('pagesinit', follow)
  eventBus.on('pagechanging', ({ pageNumber }) => onPage(pageNumber, paper.numPages))
  eventBus.on('scalechanging', ({ scale }) => onZoom(scale))
  viewer.setDocument(paper)
  linkService.setDocument(paper)
  onPage(1, paper.numPages)
  size.observe(container)
  const zoom = (steps, origin) => {
    named = ''
    viewer.updateScale({ steps, origin })
  }
  container.addEventListener('wheel', event => {
    if (!event.ctrlKey) return
    event.preventDefault()
    zoom(event.deltaY < 0 ? 1 : -1, [event.clientX, event.clientY])
  }, { passive: false })
  return {
    zoom,
    /** Two fingers: `by` times as large, around a place in the window. */
    pinch(by, x, y) {
      named = ''
      // The pages are only stretched while the fingers move, and drawn sharp after that.
      viewer.updateScale({ scaleFactor: by, origin: [x, y], drawingDelay: 400 })
    },
  }
}
