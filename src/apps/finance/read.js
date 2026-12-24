import { unzipSync, strFromU8 } from 'fflate'
import { parseSalesCsv } from '../../data/salesCsv'
import { pdfRows, tableRows } from '../../data/finance'
function sheet(bytes) {
  let size = 0
  const files = unzipSync(bytes, {
    filter: (entry) => {
      if (!/^xl\/(sharedStrings|worksheets\/sheet1)\.xml$/.test(entry.name))
        return false
      size += entry.originalSize
      if (size > 12000000) throw Error('Export a smaller sheet.')
      return true
    },
  })
  function xml(name) {
    const doc = new DOMParser().parseFromString(
      strFromU8(files[name]),
      'application/xml',
    )
    if (doc.querySelector('parsererror')) throw Error('Unreadable workbook.')
    return doc
  }
  const shared = files['xl/sharedStrings.xml']
    ? [...xml('xl/sharedStrings.xml').querySelectorAll('si')].map(
        (n) => n.textContent,
      )
    : []
  return [...xml('xl/worksheets/sheet1.xml').querySelectorAll('row')].map(
    (row) => {
      const out = []
      for (const cell of row.querySelectorAll('c')) {
        const col = cell.getAttribute('r')?.match(/^[A-Z]{1,3}/)?.[0]
        if (!col) continue
        const i =
          [...col].reduce((v, c) => 26 * v + c.charCodeAt(0) - 64, 0) - 1
        const v =
          cell.querySelector('v')?.textContent ??
          cell.querySelector('is')?.textContent ??
          ''
        if (i < 128)
          out[i] = cell.getAttribute('t') === 's' ? shared[Number(v)] : v
      }
      return out
    },
  )
}
async function ocr() {
  const [
    { createWorker },
    { default: workerPath },
    { default: corePath },
    { default: eng },
  ] = await Promise.all([
    import('tesseract.js'),
    import('tesseract.js/dist/worker.min.js?url'),
    import('tesseract.js-core/tesseract-core-lstm.wasm.js?url'),
    import('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url'),
  ])
  // Tesseract resolves a literal eng.traineddata.gz relative to this first-party URL.
  const langPath = new URL('.', new URL(eng, window.location.origin)).href
  const worker = await createWorker('eng', 1, {
    workerPath, corePath, langPath, cacheMethod: 'none', workerBlobURL: false,
    errorHandler: () => {},
  })
  await worker.setParameters({ tessedit_pageseg_mode: '6' })
  return worker
}
async function pages(bytes, range, rotate, progress) {
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs')
  pdf.GlobalWorkerOptions.workerSrc = (
    await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
  ).default
  const task = pdf.getDocument({
    data: bytes,
    isEvalSupported: false,
    useSystemFonts: true,
    disableFontFace: true,
    maxImageSize: 24000000,
  })
  const doc = await task.promise
  let worker
  try {
    const start = range ? +range.split('-')[0] : 1,
      end = range ? +(range.split('-')[1] || start) : doc.numPages
    if (start < 1 || end > doc.numPages || end < start || end - start >= 25)
      throw Error('Select up to 25 pages from this PDF.')
    const result = []
    for (let n = start; n <= end; n++) {
      progress('Reading page ' + n + ' of ' + end)
      const page = await doc.getPage(n)
      const groups = []
      for (const t of (await page.getTextContent()).items) {
        if (!t.str?.trim()) continue
        let g = groups.find((g) => Math.abs(g.y - t.transform[5]) < 2.5)
        if (!g) {
          g = { y: t.transform[5], list: [] }
          groups.push(g)
        }
        g.list.push(t)
      }
      let text = groups
        .sort((a, b) => b.y - a.y)
        .map((g) =>
          g.list
            .sort((a, b) => a.transform[4] - b.transform[4])
            .map((t) => t.str.trim())
            .join(' '),
        )
        .join('\n')
      if ((text.length < 45 && !/intentionally left blank/i.test(text)) || rotate) {
        progress('Reading scan on page ' + n + ' of ' + end)
        worker ??= await ocr()
        const rotation = (page.rotate + rotate) % 360
        const raw = page.getViewport({ scale: 1, rotation })
        const viewport = page.getViewport({
          rotation,
          scale: 2100 / Math.max(raw.width, raw.height),
        })
        const canvas = document.createElement('canvas')
        canvas.width = viewport.width
        canvas.height = viewport.height
        await page.render({
          canvas,
          canvasContext: canvas.getContext('2d'),
          viewport,
        }).promise
        text = (await worker.recognize(canvas)).data.text
        canvas.width = canvas.height = 0
      }
      result[n - 1] = text
      page.cleanup()
    }
    return result
  } finally {
    await worker?.terminate()
    await task.destroy()
  }
}
export async function readStatement(
  file,
  month,
  kind,
  reverse,
  range,
  rotate,
  progress,
) {
  if (!file || file.size > 32000000)
    throw Error('Select a statement up to 32 MB.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const hash = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('')
  const isPdf = /\.pdf$/i.test(file.name)
  const rows = isPdf
    ? pdfRows(await pages(bytes, range, rotate, progress), month, kind)
    : tableRows(
        /\.xlsx$/i.test(file.name)
          ? sheet(bytes)
          : parseSalesCsv(new TextDecoder().decode(bytes)),
        reverse,
        month,
      )
  if (rows.length > 2500)
    throw Error('Split the statement into at most 2,500 movements per section.')
  return { hash, source: file.name, section: isPdf ? range : '', kind, rows }
}
