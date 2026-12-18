// Renders the README's and the plugin page's pictures: each scene in each theme, and the cover.
// It draws the panel with its own markup (src/ui/view.ts) and stylesheet, under the variables Orca
// gives a panel in that theme (themes.ts), and has headless Chrome take the picture at 2x.
//
//   node .github/art/render.ts          # needs Google Chrome; CHROME=<path> to name another
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { composer, header, list, summary } from '../../src/ui/view.ts'
import { NOW, SCENES, type Scene } from './scenes.ts'
import { THEMES, type Theme } from './themes.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const out = join(root, 'assets', 'screenshots')
const work = mkdtempSync(join(tmpdir(), 'simple-todo-art-'))
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const WIDTH = 380
const KINDS = [
  { value: 'claude', label: 'Claude Code' },
  { value: 'codex', label: 'Codex' }
]

const css = readFileSync(join(root, 'panel', 'panel.css'), 'utf8').replace(/url\('\.\/fonts\//g, `url('file://${join(root, 'panel', 'fonts')}/`)

function themeCss(theme: Theme): string {
  return `:root{${Object.entries(theme.vars)
    .map(([name, value]) => `${name}:${value}`)
    .join(';')}}`
}

/** The panel's page as panel/index.html lays it out, its regions filled for the scene. */
function panelPage(scene: Scene, theme: Theme): string {
  const { state } = scene
  return `<!doctype html><html class="${theme.scheme}"><head><meta charset="utf-8"><style>${themeCss(theme)}${css}
    html,body{background:var(--orca-background);color:var(--orca-foreground)}
    /* Chrome lays a headless page out wider than a sidebar; the panel keeps the sidebar's width. */
    body{width:${WIDTH}px;overflow:hidden}
    ${
      // A still picture has no pointer: the list it names shows as pointed at.
      scene.pointAt
        ? `.list-row:has([data-act="list-pick"][data-value="${scene.pointAt}"]) .list-row-actions{display:flex}
    .list-row:has([data-act="list-pick"][data-value="${scene.pointAt}"]) > .menu-item{background:var(--subtle-strong)}`
        : ''
    }</style></head><body>
    <div id="app">
      <div id="header">${header(state, NOW)}</div>
      <div id="composer">${composer(state)}</div>
      <div id="summary">${summary(state, NOW)}</div>
      <div id="list">${list(state, NOW, KINDS)}</div>
    </div></body></html>`
}

/** Has headless Chrome take a picture of a page; `scale` 2 for the sharp single panels. */
function capture(page: string, file: string, width: number, height: number, scale: number): void {
  execFileSync(
    chrome,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      `--force-device-scale-factor=${scale}`,
      `--window-size=${width},${height}`,
      // Frames of other pages (the cover's panels) load before the picture.
      '--virtual-time-budget=2000',
      `--screenshot=${file}`,
      `file://${page}`
    ],
    { stdio: 'ignore' }
  )
}

function renderScene(scene: Scene, theme: Theme): string {
  const page = join(work, `${scene.id}-${theme.id}.html`)
  writeFileSync(page, panelPage(scene, theme))
  capture(page, join(out, `${scene.id}-${theme.id}.png`), WIDTH, scene.height, 2)
  return page
}

/** A panel in a window-like frame, its caption above it. */
function framed(page: string, height: number, left: number, top: number, caption: string): string {
  return `<div class="caption" style="left:${left}px;top:${top - 34}px">${caption}</div>
    <div class="frame" style="height:${height}px;left:${left}px;top:${top}px"><iframe src="file://${page}" style="height:${height}px"></iframe></div>`
}

/** What every 1600×1000 picture shares: the font, the theme's backdrop, the frames and captions. */
function stage(theme: Theme): string {
  const dark = theme.scheme === 'dark'
  return `@font-face{font-family:Geist;src:url('file://${join(root, 'panel', 'fonts', 'Geist-Variable.woff2')}') format('woff2');font-weight:100 900}
    body{margin:0;width:1600px;height:1000px;overflow:hidden;font-family:Geist,sans-serif;color:${dark ? '#f2f2f2' : '#111114'};background:${
      dark
        ? 'radial-gradient(900px 600px at 18% 20%,rgb(48 76 140 / .45),transparent 70%),radial-gradient(800px 600px at 95% 110%,rgb(120 40 90 / .30),transparent 70%),#0b0b0d'
        : 'radial-gradient(900px 600px at 15% 15%,rgb(120 160 240 / .28),transparent 70%),radial-gradient(800px 600px at 95% 110%,rgb(240 150 190 / .22),transparent 70%),#eef0f4'
    }}
    .frame{position:absolute;width:${WIDTH}px;border:1px solid ${dark ? '#2c2c30' : '#d9dbe1'};border-radius:18px;overflow:hidden;box-shadow:${
      dark ? '0 30px 80px rgb(0 0 0 / .6),0 0 0 6px rgb(255 255 255 / .03)' : '0 24px 60px rgb(20 30 60 / .16),0 0 0 6px rgb(255 255 255 / .6)'
    }}
    iframe{width:${WIDTH}px;border:0;display:block}
    .caption{position:absolute;font-size:17px;font-weight:500;color:${dark ? '#9d9da8' : '#5d606b'};letter-spacing:.01em}`
}

/** The cover: the plugin's name and what it does, beside a to-do being sent to an agent and agents reporting back. */
function renderCover(pages: Record<string, string>): void {
  const icon = `file://${join(root, 'assets', 'icon.png')}`
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>${stage(THEMES[0])}
    .copy{position:absolute;left:110px;top:200px;width:560px}
    .copy img{width:112px;height:112px;border-radius:26px;box-shadow:0 14px 40px rgb(0 0 0 / .5)}
    h1{margin:34px 0 18px;font-size:84px;font-weight:700;letter-spacing:-.03em;line-height:1}
    p{margin:0 0 36px;font-size:30px;line-height:1.35;color:#a9a9b2}
    .chips{display:flex;flex-wrap:wrap;gap:12px}
    .chips span{padding:9px 18px;border:1px solid #33333a;border-radius:999px;font-size:20px;color:#d6d6dc;background:rgb(255 255 255 / .03)}
  </style></head><body>
    <div class="copy"><img src="${icon}" alt=""><h1>Simple Todo</h1>
      <p>To-dos beside your work, handed to agents that report back.</p>
      <div class="chips"><span>Send to agent</span><span>Reports back</span><span>Needs you</span><span>All lists</span><span>Local store &amp; CLI</span><span>Colors</span></div></div>
    ${framed(pages.send, 560, 760, 150, '1 · Send a to-do to an agent')}
    ${framed(pages.reports, 700, 1170, 200, '2 · It reports back, and the to-do is ticked')}
  </body></html>`
  const page = join(work, 'cover.html')
  writeFileSync(page, html)
  capture(page, join(root, 'assets', 'cover.png'), 1600, 1000, 1)
}

/** The plugin page's pictures (at least 1280×800, so several panels side by side), in a theme. */
const SHOWCASES = [
  {
    id: 'agents',
    panels: [
      { scene: 'send', height: 560, left: 330, top: 190, caption: '1 · Send a to-do to an agent' },
      { scene: 'reports', height: 700, left: 890, top: 150, caption: '2 · It reports back, and the to-do is ticked' }
    ]
  },
  {
    id: 'panel',
    panels: [
      { scene: 'overview', height: 860, left: 90, top: 90, caption: 'Needs you first, progress at a glance' },
      { scene: 'add', height: 560, left: 610, top: 190, caption: 'Projects and priorities in color' },
      { scene: 'colors', height: 620, left: 1130, top: 160, caption: 'Color a card' }
    ]
  },
  {
    id: 'lists',
    panels: [
      { scene: 'lists-menu', height: 570, left: 330, top: 175, caption: 'Every list in one menu' },
      { scene: 'all-lists', height: 700, left: 890, top: 150, caption: 'All lists, each to-do with its list' }
    ]
  }
]

function renderShowcases(theme: Theme, pages: Record<string, string>): void {
  for (const showcase of SHOWCASES) {
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${stage(theme)}</style></head><body>
      ${showcase.panels.map((panel) => framed(pages[panel.scene], panel.height, panel.left, panel.top, panel.caption)).join('')}
    </body></html>`
    const name = `showcase-${showcase.id}-${theme.id}`
    const page = join(work, `${name}.html`)
    writeFileSync(page, html)
    capture(page, join(out, `${name}.png`), 1600, 1000, 1)
    console.log(`${name}.png`)
  }
}

mkdirSync(out, { recursive: true })
const pagesByTheme: Record<string, Record<string, string>> = {}
for (const theme of THEMES) {
  const pages: Record<string, string> = {}
  for (const scene of SCENES) {
    pages[scene.id] = renderScene(scene, theme)
    console.log(`${scene.id}-${theme.id}.png`)
  }
  pagesByTheme[theme.id] = pages
  renderShowcases(theme, pages)
}
renderCover(pagesByTheme.dark)
console.log('cover.png')
