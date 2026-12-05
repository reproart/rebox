/**
 * Makes the PDFs in src/main/pdf/fixtures and the file truth.json that says what every table in them
 * is. The PDFs come from HTML printed by Chromium, so each table's grid is known exactly.
 *
 *   node scripts/pdf-tables/generate.cjs        (needs `playwright` and its Chromium; not a project dependency)
 *
 * Re-run it only to change the fixtures; the PDFs are committed. truth.json: for each PDF, the tables
 * in it ({ header: string[], rows: string[][] }) and `prose: true` for PDFs that must have no table.
 */
const fs = require('node:fs')
const path = require('node:path')

const OUT = path.join(__dirname, '..', '..', 'src', 'main', 'pdf', 'fixtures')

// a small deterministic generator, so the fixtures do not change between runs
function rng(seed) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rand = rng(20261205)
const pick = (list) => list[Math.floor(rand() * list.length)]
const money = (n) => n.toFixed(2)

const CSS = `body{font:11px Arial;margin:36px;line-height:1.3} h1{font-size:18px} h2{font-size:14px}
table{border-collapse:collapse;margin:12px 0} td,th{padding:3px 9px;text-align:left;vertical-align:top}
.r{text-align:right} .c{text-align:center} .ruled td,.ruled th{border:1px solid #333} .zebra tr:nth-child(even){background:#eee}
.booktabs th{border-top:1.5px solid #000;border-bottom:1px solid #000} .booktabs tr:last-child td{border-bottom:1.5px solid #000} .mid td,.mid th{vertical-align:middle}`

const words = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima']
const sentence = (n) => Array.from({ length: n }, () => pick(words)).join(' ')

const tables = []
const docs = []

function table({ file, title, intro, outro, header, rows, align = [], cls = '', width = '' }) {
  const th = header.map((h, i) => `<th class="${align[i] || ''}">${h}</th>`).join('')
  const trs = rows.map((r) => `<tr>${r.map((c, i) => `<td class="${align[i] || ''}">${c}</td>`).join('')}</tr>`).join('')
  const html = `<h1>${title}</h1><p>${intro || 'Text before the table.'}</p><table class="${cls}" style="${width}"><tr>${th}</tr>${trs}</table><p>${outro || 'Text after the table.'}</p>`
  docs.push({ file, html })
  tables.push({ file, header, rows })
}

// 1. numbers, ruled / borderless / booktabs / zebra
for (const [i, cls] of ['ruled', '', 'booktabs', 'zebra'].entries()) {
  const rows = Array.from({ length: 8 }, (_, k) => [`Item ${k + 1}`, String(10 + Math.floor(rand() * 90)), money(100 + rand() * 900), pick(['in stock', 'backorder', 'discontinued'])])
  table({ file: `numbers-${cls || 'plain'}`, title: `Price list ${i + 1}`, header: ['Name', 'Qty', 'Price', 'Status'], rows, align: ['', 'r', 'r', ''], cls })
}
// 2. many columns, small font
{
  const header = ['Model', 'Params', 'Layers', 'Heads', 'Dim', 'Batch', 'LR', 'Score']
  const rows = Array.from({ length: 10 }, (_, k) => [`M-${k + 1}`, `${(k + 1) * 125}M`, String(12 + k * 2), String(8 + k), String(512 + k * 128), `${(0.5 + k * 0.25).toFixed(2)}M`, `${(6 - k * 0.3).toFixed(1)}e-4`, (60 + rand() * 30).toFixed(1)])
  table({ file: 'wide-8-columns', title: 'Model sizes', header, rows, align: ['', 'r', 'r', 'r', 'r', 'r', 'r', 'r'], cls: 'booktabs' })
}
// 3. Russian text, thousands separators and decimal commas
{
  const header = ['Наименование', 'Кол-во', 'Цена, руб.', 'Сумма, руб.']
  const names = ['Болт М8', 'Гайка М8', 'Шайба 8', 'Винт М6', 'Саморез 4х40', 'Дюбель 6х30']
  const rows = names.map((n) => {
    const q = 100 * (1 + Math.floor(rand() * 20))
    const p = 3 + rand() * 40
    return [n, String(q).replace(/\B(?=(\d{3})+(?!\d))/g, ' '), p.toFixed(2).replace('.', ','), (q * p).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d),)/g, ' ')]
  })
  table({ file: 'russian', title: 'Спецификация', intro: 'Перечень позиций по договору поставки.', outro: 'Итого по таблице шесть позиций.', header, rows, align: ['', 'r', 'r', 'r'], cls: 'ruled' })
}
// 4. wrapped cells, text at the top and in the middle of the cell
for (const cls of ['ruled', 'ruled mid']) {
  const rows = [
    ['Latency', `The system answers within ${sentence(12)} in the typical case, but may take longer under load.`, 'p95'],
    ['Throughput', `Up to ten thousand requests per second per node, ${sentence(5)}.`, 'measured on 8 cores'],
    ['Storage', `Data is kept for ninety days and then archived to cold storage, ${sentence(9)}.`, 'configurable'],
    ['Security', `Everything is encrypted in transit and at rest; ${sentence(6)}.`, 'AES-256'],
  ]
  table({ file: `wrapped-${cls.includes('mid') ? 'middle' : 'top'}`, title: 'Specifications', header: ['Feature', 'Description', 'Notes'], rows, cls, width: 'width:100%' })
}
// 5. numbers in the first column, a header made of numbers (years) and a total row
{
  const rows = Array.from({ length: 5 }, (_, k) => [String(2020 + k), String(Math.floor(rand() * 900)), String(Math.floor(rand() * 900)), String(Math.floor(rand() * 900))])
  table({ file: 'years-first-column', title: 'By year', header: ['Year', 'North', 'South', 'East'], rows, align: ['', 'r', 'r', 'r'], cls: 'booktabs' })
}
// 6. empty cells
{
  const rows = [['A', '1.0', '', '3.0'], ['B', '', '2.5', '3.5'], ['C', '1.2', '2.2', ''], ['D', '', '', '4.0'], ['E', '1.5', '2.5', '4.5']]
  table({ file: 'empty-cells', title: 'Sparse', header: ['Id', 'x', 'y', 'z'], rows, align: ['', 'r', 'r', 'r'], cls: 'ruled' })
}
// 7. cells with several words, two columns only
{
  const rows = [['Term', 'Short definition'], ['Latency', 'Time to first answer'], ['Throughput', 'Requests per second'], ['Capacity', 'Maximum stored data'], ['Uptime', 'Share of time in service']].slice(1)
  table({ file: 'two-columns-words', title: 'Glossary', header: ['Term', 'Meaning'], rows, cls: 'ruled' })
}
// 8. a two-level header with merged cells
{
  const rows = ['North', 'South', 'East', 'West'].map((r) => [r, ...[0, 1, 2, 3].map(() => String(Math.floor(rand() * 90) + 10))])
  const html = `<h1>Merged header</h1><table class="ruled"><tr><th rowspan=2 class="mid">Region</th><th colspan=2>2025</th><th colspan=2>2026</th></tr><tr><th>Q1</th><th>Q2</th><th>Q1</th><th>Q2</th></tr>${rows.map((r) => `<tr class="mid">${r.map((c, i) => `<td class="${i ? 'r' : ''}">${c}</td>`).join('')}</tr>`).join('')}</table><p>After.</p>`
  docs.push({ file: 'merged-header', html })
  tables.push({ file: 'merged-header', header: ['Region', '2025 Q1', '2025 Q2', '2026 Q1', '2026 Q2'], rows })
}
// 9. a table in the middle of paragraphs, and two tables on one page
{
  const a = Array.from({ length: 4 }, (_, k) => [`a${k}`, String(k * 3 + 1), String(k * 7 + 2)])
  const b = Array.from({ length: 4 }, (_, k) => [`b${k}`, `x${k}`, `y${k}`])
  const html = `<h1>Two tables</h1><p>${sentence(30)}.</p><table class="ruled"><tr><th>Key</th><th>One</th><th>Two</th></tr>${a.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table><p>${sentence(40)}.</p><table class="booktabs"><tr><th>Key</th><th>First</th><th>Second</th></tr>${b.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table><p>${sentence(20)}.</p>`
  docs.push({ file: 'two-tables', html })
  tables.push({ file: 'two-tables', header: ['Key', 'One', 'Two'], rows: a })
  tables.push({ file: 'two-tables', header: ['Key', 'First', 'Second'], rows: b })
}

// 10. a table of contents: titles on the left, page numbers on the right (no header)
{
  const titles = ['Introduction', 'Methods', 'Results', 'Discussion', 'References']
  const rows = titles.map((t, i) => [`${i + 1}. ${t}`, String(3 + i * 7)])
  const html = `<h1>Contents</h1>${rows.map(([t, n]) => `<p style="display:flex"><span>${t}</span><span style="flex:1;border-bottom:1px dotted #000;margin:0 4px"></span><span>${n}</span></p>`).join('')}`
  docs.push({ file: 'contents', html })
  tables.push({ file: 'contents', header: ['', ''], rows })
}

// --- prose: nothing here may become a table
const prose = {
  'prose-two-columns': `<div style="column-count:2;column-gap:36px">${Array.from({ length: 16 }, () => `<p>${sentence(28)}.</p>`).join('')}</div>`,
  'prose-bullets': `<h1>List</h1><ul>${Array.from({ length: 8 }, () => `<li>${sentence(14)}.</li>`).join('')}</ul><ol>${Array.from({ length: 6 }, () => `<li>${sentence(12)}.</li>`).join('')}</ol>`,
  'prose-text': `<h1>Article</h1>${Array.from({ length: 6 }, () => `<p style="text-align:justify">${sentence(70)}.</p>`).join('')}`,
}
for (const [file, html] of Object.entries(prose)) {
  docs.push({ file, html })
  tables.push({ file, prose: true })
}

;(async () => {
  const { chromium } = require('playwright')
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch()
  const page = await browser.newPage()
  for (const { file, html } of docs) {
    await page.setContent(`<style>${CSS}</style>${html}`)
    await page.pdf({ path: path.join(OUT, `${file}.pdf`), format: 'A4' })
  }
  await browser.close()
  fs.writeFileSync(path.join(OUT, 'truth.json'), `${JSON.stringify(tables, null, 1)}\n`)
  console.log(`${docs.length} PDFs, ${tables.length} entries in ${OUT}`)
})()
