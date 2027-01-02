import type { MermaidConfig } from 'mermaid'

/**
 * Diagrams in the colours of the app, for each of its themes. The values are those of static/globals.css, written out:
 * a diagram is an <img>, which does not see the variables of the page, and Mermaid computes with them.
 */

export type DiagramTheme = 'light' | 'dark'

interface Palette {
  page: string
  text: string
  quiet: string
  line: string
  border: string
  /** a box, its border, and a box that stands back */
  box: string
  boxBorder: string
  area: string
  areaBorder: string
  note: string
  noteBorder: string
  good: string
  goodBorder: string
  bad: string
  badBorder: string
  /** grounds for words: branches of a mind map, periods of a timeline */
  grounds: string[]
}

const LIGHT: Palette = {
  page: '#ffffff',
  text: '#26262b',
  quiet: '#5a5a63',
  line: '#8a8a93',
  border: '#dee2e6',
  box: '#edf5fd',
  boxBorder: '#8fc0ee',
  area: '#f7f8fa',
  areaBorder: '#dee2e6',
  note: '#fff6dc',
  noteBorder: '#f0d48a',
  good: '#dff5ec',
  goodBorder: '#7fd0b3',
  bad: '#fde4e4',
  badBorder: '#f2a0a0',
  grounds: ['#d9eafb', '#d5f1e6', '#fdeecb', '#fadfe6', '#e5e0fa', '#d3eef3', '#fce4d3', '#e5efd2'],
}

const DARK: Palette = {
  page: '#242424',
  text: '#ececf0',
  quiet: '#c1c1c9',
  line: '#8b8b94',
  border: '#495057',
  box: '#22364a',
  boxBorder: '#3d6e9c',
  area: '#2c2c30',
  areaBorder: '#45454c',
  note: '#40381f',
  noteBorder: '#7d6a33',
  good: '#1f4037',
  goodBorder: '#3a8a71',
  bad: '#4f2a2c',
  badBorder: '#a25054',
  grounds: ['#27435f', '#22493d', '#4c3e1f', '#4c2f3b', '#3b3560', '#1f4954', '#4f3626', '#39462a'],
}

/** For shapes that carry little text, one set for both themes: white can be read on each */
const STRONG = ['#3b7fc4', '#2c8f73', '#b0802a', '#b25673', '#7768c8', '#2f8799', '#b86a35', '#6f8a3c']

// An <img> has no web fonts, so the font of the page would be measured here and another one drawn there.
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'

/** One colour for each number that Mermaid may ask for: cScale0…, pie1… */
const numbered = (name: string, from: number, count: number, colour: (i: number) => string) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`${name}${i + from}`, colour(i)]))
const of = (list: string[]) => (i: number) => list[i % list.length]

const DAY = 86_400_000

/**
 * A plan: dates short enough not to run into each other, and the line of today only where the plan is near it (Mermaid
 * draws it over the names at the edge otherwise).
 */
export function planConfig(source: string, now = Date.now()): { axisFormat?: string; today: boolean } {
  if (!/^\s*gantt\b/m.test(source)) return { today: true }
  const days = [...source.matchAll(/\b\d{4}-\d\d-\d\d\b/g)].map((m) => Date.parse(m[0])).filter(Number.isFinite)
  if (days.length === 0) return { today: true }
  const first = Math.min(...days)
  const last = Math.max(...days)
  const byHours = /^\s*dateFormat\s.*[Hh]/m.test(source) && last - first <= 2 * DAY
  return {
    axisFormat: byHours ? '%H:%M' : last - first > 300 * DAY ? '%m.%Y' : '%d.%m',
    // the last date is a beginning more often than an end
    today: now >= first && now <= last + 60 * DAY,
  }
}

export function diagramConfig(theme: DiagramTheme, source = ''): MermaidConfig {
  const plan = planConfig(source)
  const c = theme === 'dark' ? DARK : LIGHT
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    // a mistake is told by us; Mermaid would leave a picture of a bomb at the end of the page
    suppressErrorRendering: true,
    theme: 'base',
    fontFamily: FONT,
    flowchart: { curve: 'basis', padding: 14, nodeSpacing: 44, rankSpacing: 48, wrappingWidth: 220 },
    // as wide as a column of text: on its own it takes the width of the window and is then shrunk past reading
    gantt: {
      useWidth: 720,
      barHeight: 24,
      barGap: 6,
      fontSize: 12,
      sectionFontSize: 13,
      leftPadding: 96,
      topPadding: 48,
      ...(plan.axisFormat ? { axisFormat: plan.axisFormat } : {}),
    },
    timeline: { disableMulticolor: false },
    themeVariables: {
      darkMode: theme === 'dark',
      background: c.page,
      fontFamily: FONT,
      fontSize: '14px',
      textColor: c.text,
      titleColor: c.text,
      lineColor: c.line,
      primaryColor: c.box,
      primaryBorderColor: c.boxBorder,
      primaryTextColor: c.text,
      secondaryColor: c.good,
      secondaryBorderColor: c.goodBorder,
      secondaryTextColor: c.text,
      tertiaryColor: c.area,
      tertiaryBorderColor: c.areaBorder,
      tertiaryTextColor: c.text,
      mainBkg: c.box,
      nodeBorder: c.boxBorder,
      nodeTextColor: c.text,
      clusterBkg: c.area,
      clusterBorder: c.areaBorder,
      defaultLinkColor: c.line,
      arrowheadColor: c.line,
      edgeLabelBackground: c.page,
      errorBkgColor: c.bad,
      errorTextColor: c.text,
      noteBkgColor: c.note,
      noteBorderColor: c.noteBorder,
      noteTextColor: c.text,
      // messages between participants
      actorBkg: c.box,
      actorBorder: c.boxBorder,
      actorTextColor: c.text,
      actorLineColor: c.border,
      signalColor: c.quiet,
      signalTextColor: c.text,
      labelBoxBkgColor: c.area,
      labelBoxBorderColor: c.areaBorder,
      labelTextColor: c.text,
      loopTextColor: c.text,
      activationBkgColor: c.good,
      activationBorderColor: c.goodBorder,
      sequenceNumberColor: c.page,
      // states, classes, tables
      transitionColor: c.line,
      transitionLabelColor: c.text,
      stateLabelColor: c.text,
      stateBkg: c.box,
      labelBackgroundColor: c.page,
      compositeBackground: c.area,
      compositeTitleBackground: c.area,
      compositeBorder: c.areaBorder,
      altBackground: c.area,
      specialStateColor: c.line,
      innerEndBackground: c.line,
      classText: c.text,
      rowOdd: c.area,
      rowEven: c.page,
      attributeBackgroundColorOdd: c.area,
      attributeBackgroundColorEven: c.page,
      // plans
      sectionBkgColor: c.area,
      altSectionBkgColor: c.page,
      sectionBkgColor2: c.area,
      gridColor: c.border,
      taskBkgColor: c.box,
      taskBorderColor: c.boxBorder,
      activeTaskBkgColor: STRONG[0],
      activeTaskBorderColor: STRONG[0],
      doneTaskBkgColor: c.good,
      doneTaskBorderColor: c.goodBorder,
      critBkgColor: c.bad,
      critBorderColor: c.badBorder,
      taskTextColor: c.text,
      taskTextDarkColor: c.text,
      taskTextLightColor: c.text,
      taskTextOutsideColor: c.text,
      todayLineColor: c.badBorder,
      // many things, each in a colour of its own
      ...numbered('cScale', 0, 12, of(c.grounds)),
      ...numbered('cScaleLabel', 0, 12, () => c.text),
      ...numbered('cScaleInv', 0, 12, of(STRONG)),
      ...numbered('cScalePeer', 0, 12, of(STRONG)),
      ...numbered('pie', 1, 12, of(STRONG)),
      pieTitleTextSize: '17px',
      pieTitleTextColor: c.text,
      pieSectionTextColor: '#ffffff',
      pieSectionTextSize: '14px',
      pieLegendTextColor: c.text,
      pieLegendTextSize: '14px',
      pieStrokeColor: c.page,
      pieStrokeWidth: '2px',
      pieOuterStrokeWidth: '0px',
      pieOpacity: '1',
      ...numbered('git', 0, 8, of(STRONG)),
      ...numbered('gitInv', 0, 8, () => c.page),
      ...numbered('gitBranchLabel', 0, 8, () => '#ffffff'),
      commitLabelColor: c.quiet,
      commitLabelBackground: c.area,
      tagLabelColor: c.text,
      tagLabelBackground: c.box,
      tagLabelBorder: c.boxBorder,
      quadrant1Fill: c.grounds[1],
      quadrant2Fill: c.grounds[0],
      quadrant3Fill: c.area,
      quadrant4Fill: c.grounds[2],
      ...numbered('quadrant', 1, 4, () => c.text),
      quadrantPointFill: STRONG[0],
      quadrantPointTextFill: c.text,
      quadrantTitleFill: c.text,
      quadrantXAxisTextFill: c.quiet,
      quadrantYAxisTextFill: c.quiet,
      quadrantInternalBorderStrokeFill: c.border,
      quadrantExternalBorderStrokeFill: c.border,
      xyChart: {
        backgroundColor: 'transparent',
        titleColor: c.text,
        xAxisTitleColor: c.quiet,
        xAxisLabelColor: c.quiet,
        xAxisTickColor: c.border,
        xAxisLineColor: c.border,
        yAxisTitleColor: c.quiet,
        yAxisLabelColor: c.quiet,
        yAxisTickColor: c.border,
        yAxisLineColor: c.border,
        plotColorPalette: STRONG.join(', '),
      },
    },
    themeCSS: `
      .node rect.basic, .node rect.label-container, rect.actor, .cluster rect, .task, rect.note { rx: 6px; ry: 6px }
      .edgeLabel, .edgeLabel p { background-color: ${c.page} }
      .activeText0, .activeText1, .activeText2, .activeText3 { fill: #ffffff !important }
      .grid .tick line, .grid path { stroke: ${c.border} }
      ${plan.today ? '' : '.today { display: none }'}
      .eventWrapper { filter: none }
      foreignObject { overflow: visible }
      .mindmap-node text, .mindmap-node .nodeLabel, .mindmap-node span { fill: ${c.text} !important; color: ${c.text} !important }
      .section-root rect, .section-root circle, .section-root path { fill: ${STRONG[0]} !important }
      .section-root.mindmap-node text, .section-root.mindmap-node .nodeLabel, .section-root.mindmap-node span { fill: #ffffff !important; color: #ffffff !important }
      .slice { font-weight: 500 }
    `,
  }
}
