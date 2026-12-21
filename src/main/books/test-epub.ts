const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (const byte of data) c = TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** A zip with the files stored (not compressed): enough to make a small EPUB for the tests */
export function makeZip(files: Record<string, string | Buffer>): Buffer {
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const nameBytes = Buffer.from(name, 'utf8')
    const crc = crc32(data as unknown as Uint8Array)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    parts.push(local, nameBytes, data)
    const head = Buffer.alloc(46)
    head.writeUInt32LE(0x02014b50, 0)
    head.writeUInt16LE(20, 4)
    head.writeUInt16LE(20, 6)
    head.writeUInt32LE(crc, 16)
    head.writeUInt32LE(data.length, 20)
    head.writeUInt32LE(data.length, 24)
    head.writeUInt16LE(nameBytes.length, 28)
    head.writeUInt32LE(offset, 42)
    central.push(head, nameBytes)
    offset += 30 + nameBytes.length + data.length
  }
  const centralBytes = Buffer.concat(central as unknown as Uint8Array[])
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 8)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(centralBytes.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, centralBytes, end] as unknown as Uint8Array[])
}

/** 1×1 PNG */
export const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

const CONTAINER = `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`

/** An EPUB 3 book of two chapters with a nav document (nested), a cover and a picture in the first chapter */
export function epub3(extra: Record<string, string | Buffer> = {}): Buffer {
  return makeZip({
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': CONTAINER,
    'OEBPS/content.opf': `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>The Test Book</dc:title><dc:creator>A. Writer</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/><item id="pic" href="img/pic.png" media-type="image/png"/><item id="cover" href="img/cover.png" media-type="image/png" properties="cover-image"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
    'OEBPS/nav.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="text/ch1.xhtml">Chapter One</a><ol><li><a href="text/ch1.xhtml#part">A part of one</a></li></ol></li><li><a href="text/ch2.xhtml">Chapter Two</a></li></ol></nav></body></html>`,
    'OEBPS/text/ch1.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>One</title><style>p{color:red}</style><script>alert(1)</script></head><body><h1 id="top">Chapter One</h1><p onclick="steal()" style="color:red">First paragraph with a <a href="ch2.xhtml#end">link to two</a>, <a href="http://example.com/x">a site</a>, <a href="javascript:alert(1)">bad</a> and <a href="#part">a place</a>.</p><h2 id="part">A part</h2><p>The Rabbit says hello. <img src="../img/pic.png" alt="a pixel"/> <img src="https://evil.example/track.png" alt="remote"/></p><iframe src="https://evil.example"></iframe><form><input name="x"/></form></body></html>`,
    'OEBPS/text/ch2.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter Two</h1><p id="end">The end of the rabbit story. Another RABBIT.</p><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="../img/pic.png"/></svg></body></html>`,
    'OEBPS/img/pic.png': PIXEL,
    'OEBPS/img/cover.png': PIXEL,
    ...extra,
  })
}

/** An EPUB 2 book: its contents are an NCX file */
export function epub2(): Buffer {
  return makeZip({
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': CONTAINER,
    'OEBPS/content.opf': `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Old Book</dc:title><dc:creator>B. Author</dc:creator></metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="c1" href="a.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine toc="ncx"><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
    'OEBPS/toc.ncx': `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap><navPoint id="n1"><navLabel><text>First</text></navLabel><content src="a.xhtml"/><navPoint id="n2"><navLabel><text>Nested</text></navLabel><content src="a.xhtml#s"/></navPoint></navPoint><navPoint id="n3"><navLabel><text>Second</text></navLabel><content src="b.xhtml"/></navPoint></navMap></ncx>`,
    'OEBPS/a.xhtml': '<html><body><h1>First</h1><p id="s">Alpha text.</p></body></html>',
    'OEBPS/b.xhtml': '<html><body><h1>Second</h1><p>Beta text.</p></body></html>',
  })
}
