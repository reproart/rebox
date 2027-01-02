import { IconCode, IconSchema } from '@tabler/icons-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Gallery, Item } from 'react-photoswipe-gallery'
import { cn } from '@/lib/utils'
import { drawDiagram } from '@/packages/mermaid/draw'
import { copyToClipboard } from '@/packages/navigator'
import * as picUtils from '@/packages/pic_utils'
import platform from '@/platform'
import { useUIStore } from '@/stores/uiStore'
import * as toastActions from '../stores/toastActions'

export function MessageMermaid(props: { source: string; theme: 'light' | 'dark'; generating?: boolean }) {
  const { source, theme, generating } = props
  const { t } = useTranslation()

  const [image, setImage] = useState<MermaidImage | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (generating) {
      return
    }
    let cancelled = false
    mermaidCodeToImage(source, theme)
      .then((result) => {
        if (!cancelled) {
          setImage(result)
          setFailed(false)
        }
      })
      .catch((error) => {
        console.error('mermaid render failed', error)
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [source, theme, generating])

  if (generating) {
    // 测试下来，发现这种方法是视觉效果最好的。
    // 如果根据 mermaid 是否正常渲染来判断，有时候残缺的 mermaid 也可以渲染出部分图形，这会造成视觉上的闪屏混乱。
    return <Loading />
  }
  if (failed) {
    return (
      <div className="my-2">
        <div className="text-xs text-chatbox-tint-tertiary mb-1" style={{ fontFamily: 'var(--rebox-font-sans)' }}>
          {t('This diagram has a mistake in it and could not be drawn. Here is its text:')}
        </div>
        <pre className="whitespace-pre-wrap text-xs">{source}</pre>
      </div>
    )
  }
  if (!image) {
    return <Loading />
  }
  return <MermaidImagePreview image={image} mermaidCode={source} />
}

export function Loading() {
  return (
    <div className="inline-flex items-center gap-2 border border-solid border-gray-500 rounded-md p-2 my-2">
      <IconSchema size={30} />
      <span>Loading...</span>
    </div>
  )
}

type MermaidImage = picUtils.SvgImage

/**
 * Rebox: the diagram is shown as an <img>, never put into the page as HTML. A diagram comes from
 * the model's reply, so it may come from a prompt injection; an SVG inside <img> runs no scripts
 * and can't reach the page. On click it opens as a PNG in the picture viewer, as before.
 */
function MermaidImagePreview(props: { image: MermaidImage; mermaidCode: string; className?: string }) {
  const { image, mermaidCode, className } = props
  const { t } = useTranslation()
  const setPictureShow = useUIStore((s) => s.setPictureShow)
  return (
    <div
      className={cn('cursor-pointer my-2', className)}
      onClick={async () => {
        const pngBase64 = await picUtils.svgToPngBase64(image.src)
        setPictureShow({
          picture: {
            url: pngBase64,
          },
          extraButtons: [
            {
              onClick: () => {
                copyToClipboard(mermaidCode)
                toastActions.add(t('copied to clipboard'))
              },
              icon: <IconCode size={24} />,
            },
          ],
        })
      }}
    >
      <img
        src={image.src}
        alt="mermaid diagram"
        className="block w-full"
        style={image.width ? { maxWidth: image.width } : undefined}
      />
    </div>
  )
}

export function SVGPreview(props: { xmlCode: string; className?: string; generating?: boolean }) {
  let { xmlCode, className, generating } = props
  const svgBase64 = useMemo(() => {
    if (!xmlCode.includes('</svg') && generating) {
      return ''
    }
    // xmlns 属性告诉浏览器该 XML 文档使用的是 SVG 命名空间，缺少该属性会导致浏览器无法正确渲染 SVG 代码。
    if (!xmlCode.includes('xmlns="http://www.w3.org/2000/svg"')) {
      xmlCode = xmlCode.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"')
    }
    try {
      return picUtils.svgCodeToBase64(xmlCode)
    } catch (e) {
      console.error(e)
      return ''
    }
  }, [xmlCode, generating])

  const size = useMemo(() => {
    const parser = new DOMParser()
    const doc = parser.parseFromString(xmlCode, 'image/svg+xml')
    const svgEl = doc.documentElement

    let width = parseInt(svgEl.getAttribute('width') || '') || 0
    let height = parseInt(svgEl.getAttribute('height') || '') || 0
    const viewBox = svgEl.getAttribute('viewBox')
    if ((!width || !height) && viewBox) {
      const vb = viewBox.trim().split(/\s+/).map(Number)
      if (vb.length === 4 && Number.isFinite(vb[2]) && Number.isFinite(vb[3])) {
        width = width || Math.max(1, Math.round(vb[2]))
        height = height || Math.max(1, Math.round(vb[3]))
      }
    }
    return { width, height }
  }, [xmlCode])

  if (!svgBase64) {
    return <Loading />
  }

  return (
    <Gallery
      uiElements={[
        {
          name: 'custom-rotate-button',
          ariaLabel: 'Rotate',
          order: 9,
          isButton: true,
          html: {
            isCustomSVG: true,
            inner:
              '<path d="M20.5 14.3 17.1 18V10h-2.2v7.9l-3.4-3.6L10 16l6 6.1 6-6.1ZM23 23H9v2h14Z" id="pswp__icn-download"/>',
            outlineID: 'pswp__icn-download',
          },
          appendTo: 'bar',
          onClick: async () => {
            if (platform.type === 'mobile') {
              const pngBase64 = await picUtils.svgToPngBase64(svgBase64)
              platform.exporter.exportImageFile(`svg_${Math.random().toString(36).substring(7)}`, pngBase64)
            } else {
              platform.exporter.exportByUrl(`svg_${Math.random().toString(36).substring(7)}`, svgBase64)
            }
          },
        },
      ]}
    >
      <div className={cn('cursor-pointer my-2', className)}>
        <Item original={svgBase64} thumbnail={svgBase64} width={size.width} height={size.height}>
          {({ ref, open }) => (
            <img
              className="!w-auto min-w-24"
              ref={ref}
              src={svgBase64}
              alt="svg preview"
              width={size.width}
              // height={size.height}
              onClick={open}
            />
          )}
        </Item>
      </div>
    </Gallery>
  )
}

async function mermaidCodeToImage(source: string, theme: 'light' | 'dark'): Promise<MermaidImage> {
  // five megabytes that most chats never need: loaded with the first diagram
  const { default: mermaid } = await import('mermaid')
  return picUtils.svgMarkupToImage(await drawDiagram(mermaid, source, theme))
}
