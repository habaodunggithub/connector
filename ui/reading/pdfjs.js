// The viewer part of PDF.js looks for the library here, so this has to run before it.
import * as library from 'pdfjs-dist'
globalThis.pdfjsLib = library
