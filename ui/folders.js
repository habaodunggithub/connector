import {
  ArrowDownAZ,
  ArrowUp,
  CalendarArrowDown,
  ChevronDown,
  ChevronRight,
  Copy,
  Ellipsis,
  Eye,
  EyeOff,
  File,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Globe,
  HardDriveDownload,
  Image,
  Link2,
  Pencil,
  PencilLine,
  Plus,
  Search,
  SquareTerminal,
  Star,
  Trash2,
  X,
} from 'lucide'
import {
  $,
  basename,
  btn,
  bytes,
  esc,
  host,
  icon,
  nameFor,
  row,
  shortPath,
  toast,
  when,
  windows,
  wrapPath,
} from './dom.js'
import { t } from './i18n.js'
import { isPinned, movePins, pinsOf, putBack, togglePin } from './pins.js'
import { hasTerminals } from './parts.js'
import { leave } from './reading/viewer.js'
import { ask, hide, isOpen, show } from './sheet.js'
import { idOf } from './shell.js'
import { artOf } from './theme.js'

const parent = (path) => path.slice(0, path.lastIndexOf('/')) || '/'
const join = (dir, name) => (dir === '/' ? '' : dir) + '/' + name
const PICTURE = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i
const TEXT = /\.(md|txt|log|json|py|js|ts|css|html|xml|java|c|h|cpp|rs|go|sh|fish|toml|ya?ml|conf|ini)$/i

export function folderBrowser({ request, render, open, serve, look }) {
  const here = { id: idOf(host), label: host.host || host.ip, platform: host.platform, here: host.here }
  const terminals = hasTerminals(host)
  const pins = () => pinsOf(here.id)
  const home = host.home || '~'
  const branches = new Map()
  let root,
    task,
    problem = '',
    hidden = false,
    newest = false, // sorted by time instead of by name
    finding = false,
    findTimer,
    callbacks = [], // of the page
    sheetCalls = [], // of the sheet above it, which outlives a re-render
    history = [],
    target, // folder waiting for the list of sessions
    carried = '', // path of what is being moved to another folder
    unpinned = [], // with the last item that went to the trash
    stale = [] // folders on the page to read again
  const action = (fn) => 'dir:' + (callbacks.push(fn) - 1)
  const later = (fn) => 'dir:s' + (sheetCalls.push(fn) - 1)
  const button = (fn, i, txt, cls, label) => btn(action(fn), i, txt, cls, label)

  function load(path, kind = 'go', extra = {}) {
    if (task) return false
    task = { path, kind, y: scrollY }
    problem = ''
    request(kind === 'mkdir' ? 'mkdir' : 'browse', { path, hidden, sort: newest ? 'new' : 'name', ...extra })
    $('#list')?.setAttribute('aria-busy', 'true')
    return true
  }

  function complete(result) {
    const done = task
    task = null
    if (!done) return
    $('#list')?.setAttribute('aria-busy', 'false')
    const data = result.directory
    if (result.error || !data) {
      if (done.kind === 'back') history.pop()
      problem = result.error || t('The folder could not be read.')
      toast(problem)
    } else if (done.kind === 'expand') {
      // Symlinks can point back to an ancestor. Only follow them as a new root.
      if (data.path === done.path) branches.set(done.path, data)
      else toast(t('Tap the name of the link to open its folder.'))
    } else if (done.kind === 'more') {
      const node = done.path === root.path ? root : branches.get(done.path)
      if (node && data.path === node.path) {
        data.entries = [...node.entries, ...data.entries]
        Object.assign(node, data)
      }
    } else {
      if (done.kind === 'back') history.pop()
      else if (root && root.path !== data.path) {
        history.push({ path: root.path, y: done.y })
        if (history.length > 50) history.shift()
      }
      if (root?.path !== data.path) finding = false
      if (done.kind !== 'refresh') branches.clear()
      root = data
      hidden = data.hidden
      if (done.kind === 'mkdir') toast(t('Folder created'))
    }
    render()
    if ($('#list')) {
      if (!problem && ['go', 'mkdir', 'filter'].includes(done.kind)) scrollTo(0, 0)
      else if (!problem && done.kind === 'back') scrollTo(0, done.restore)
      else scrollTo(0, done.y)
    }
    // Typing went on while the previous filter was being read.
    if (finding && root && $('#find') && $('#find').value.trim() !== root.query) filter()
    else if (!finding && !problem && root?.query) load(root.path, 'filter')
    readStale()
  }
  function readStale() {
    while (!task && stale.length) {
      const path = stale.shift()
      if (path === root?.path) load(path, 'refresh', { query: root.query })
      else if (branches.has(path)) load(path, 'expand')
    }
  }

  function back() {
    if (finding) {
      stopFinding()
      return true
    }
    if (task) return true
    const last = history.at(-1)
    if (!last) return false
    load(last.path, 'back')
    task.restore = last.y
    return true
  }

  function filter() {
    const query = $('#find')?.value.trim()
    if (query != null && query !== root.query) load(root.path, 'filter', { query })
  }
  function find() {
    finding = true
    render()
    const field = $('#find')
    field.oninput = () => {
      clearTimeout(findTimer)
      findTimer = setTimeout(filter, 220)
    }
    field.onkeydown = (e) => {
      if (e.key === 'Enter') field.blur()
    }
    field.focus()
  }
  function stopFinding() {
    clearTimeout(findTimer)
    finding = false
    if (!root?.query || !load(root.path, 'filter')) render()
  }

  /* Changing what is there */

  const within = (path, folder) => path === folder || path.startsWith(folder + '/')
  function manageRows(path) {
    if (path === '/' || within(home, path)) return ''
    const name = basename(path)
    /** An open file is closed first, as it will be somewhere else. */
    const apart = (fn) => later(async () => (await leave()) && fn())
    return (
      row(
        apart(() =>
          ask(t('Rename'), {
            value: name,
            submit: t('Save'),
            accept(value) {
              if (!value.trim() || value.includes('/') || ['.', '..'].includes(value)) return t('A name cannot be . or .. or contain /.')
              if (value !== name) request('renameItem', { path, name: value })
            },
          }),
        ),
        Pencil,
        t('Rename'),
      ) +
      row(
        apart(() => {
          carried = path
          finding = false
          render()
          toast(t('Open the folder it should go to.'))
        }),
        FolderInput,
        t('Move'),
      ) +
      row(apart(() => request('trash', { path })), Trash2, t('Move to the trash'), '', 'red')
    )
  }
  function drop() {
    const path = carried
    carried = ''
    render()
    toast(t('Moving {name}…', { name: basename(path) }))
    request('moveItem', { path, to: root.path })
  }
  /** Something was renamed, moved, thrown away or put back. */
  function changed(op, result) {
    if (result.error) {
      toast(result.error)
      return root && stale.push(root.path) && readStale()
    }
    const { old, path, trashed } = result
    if (op === 'untrash') {
      putBack(here.id, unpinned)
      unpinned = []
    } else {
      const now = (p) => (within(p, old) ? path && path + p.slice(old.length) : p)
      const lost = movePins(here.id, old, path)
      if (!path) unpinned = lost
      history = history.map((h) => ({ ...h, path: now(h.path) })).filter((h) => h.path)
      if (carried && within(carried, old)) carried = now(carried) || ''
      for (const p of [...branches.keys()]) if (within(p, old)) branches.delete(p)
      if (root && within(root.path, old)) {
        root.path = now(root.path) || parent(old)
        branches.clear()
        stale = [root.path]
      }
    }
    if (trashed) toast(t('{name} is in the trash', { name: basename(old) }), 'undo:' + trashed, t('Undo'))
    else toast({ renameItem: t('Renamed'), moveItem: t('Moved'), untrash: t('It is back') }[op])
    reread([parent(old), path && parent(path)])
    render()
  }
  function reread(list) {
    stale.push(...list.filter((p) => p && !stale.includes(p)))
    readStale()
  }

  function menu() {
    const pinned = isPinned(here.id, root.path)
    sheetCalls = []
    show(
      basename(root.path),
      row(later(() => {
        togglePin(here.id, root.path)
        render()
      }), Star, pinned ? t('Unpin') : t('Pin folder'), '', pinned ? 'pinned' : '') +
        row(
          later(() =>
            ask(t('New folder'), {
              placeholder: t('Name of the folder'),
              submit: t('Create and open'),
              accept(name) {
                if (!name.trim() || name.includes('/') || ['.', '..'].includes(name))
                  return t('A folder name cannot be . or .. or contain /.')
                load(root.path, 'mkdir', { name })
              },
            }),
          ),
          FolderPlus,
          t('New folder'),
        ) +
        row(
          later(() =>
            ask(t('Go to a path'), {
              value: root.path,
              placeholder: t('/ or ~/…'),
              submit: t('Open'),
              accept(path) {
                if (!path) return t('Type a path on the computer.')
                load(path)
              },
            }),
          ),
          PencilLine,
          t('Go to a path'),
        ) +
        row(
          later(() => load(root.path, 'filter', { hidden: !hidden, query: root.query })),
          hidden ? EyeOff : Eye,
          hidden ? t('Hide hidden items') : t('Show hidden items'),
        ) +
        row(
          later(() => {
            newest = !newest
            load(root.path, 'filter', { query: root.query })
          }),
          newest ? ArrowDownAZ : CalendarArrowDown,
          newest ? t('Sort by name') : t('Newest first'),
        ) +
        (terminals ? row(later(() => setTimeout(() => serve(root.path))), Globe, t('Create a port here')) : '') +
        row(later(() => copy(root.path)), Copy, t('Copy the path')) +
        manageRows(root.path),
    )
  }
  function copy(text) {
    Connector.copy?.(text)
    toast(t('Copied'))
  }

  /** Shows one of `files` ({ name, path, size }). Away from the list, in the terminal, there is none to move it in. */
  function openFile(files, index, manage = true) {
    return look(here, files, index, {
      download: here.here ? undefined : (_, path) => fetch(path), // They are on this phone already.
      more: (file, reading) => fileMenu(file, reading, manage),
      closed: (changed) => changed && reread([parent(files[index].path)]),
    })
  }
  function fetch(path) {
    toast(t('Fetching the file…'))
    request('get', { path })
  }
  function fileMenu({ name, path }, reading, manage) {
    sheetCalls = []
    show(
      name,
      `<p class="path">${wrapPath(shortPath(path))}</p>` +
        (reading.text ? row(later(() => copy(reading.text())), Copy, t('Copy text')) : '') +
        row(later(() => copy(path)), Link2, t('Copy the path')) +
        (here.here ? '' : row(later(() => fetch(path)), HardDriveDownload, t('Save on the phone'))) +
        (manage ? manageRows(path) : ''),
    )
  }

  function crumbs() {
    const parts = root.path.split('/').filter(Boolean)
    return `<div class="crumbs">${['/', ...parts]
      .map((name, i) => {
        const path = '/' + parts.slice(0, i).join('/')
        return (i ? icon(ChevronRight) : '') + button(() => load(path), null, name, 'crumb', path)
      })
      .join('')}</div>`
  }

  function places() {
    const now = root?.path
    const list = [
      [home, t('Home')],
      ['/', t('Root')],
      ...pins().map((p) => [p, basename(p)]),
    ]
    return `<div class="places">${root ? button(find, Search, '', 'circle', t('Search this folder')) : ''}${list
      .map(([p, label]) => button(() => load(p), null, label, p === now ? 'chip on' : 'chip', p))
      .join('')}</div>`
  }

  function tree(node, depth = 0) {
    const files = node.entries.filter((item) => !item.directory).map((item) => ({ name: item.name, path: join(node.path, item.name), size: item.size }))
    const rows = node.entries
      .map((item) => {
        const path = join(node.path, item.name)
        const child = branches.get(path)
        if (!item.directory)
          return `<button class="entry file" data-act="${action(() => openFile(files, files.findIndex((file) => file.path === path)))}">
            ${icon(item.link ? Link2 : TEXT.test(item.name) ? FileText : PICTURE.test(item.name) ? Image : File)}
            <span class="grow">${esc(item.name)}</span><small>${item.size == null ? '—' : bytes(item.size)}</small></button>`
        const toggle = () => {
          if (child) {
            branches.delete(path)
            render()
          } else load(path, 'expand')
        }
        return `<div class="branchLine"><button class="entry grow" data-act="${action(() => load(path))}"${terminals ? ` data-hold="${action(() => pick(path))}"` : ''}>
          ${icon(item.link ? Link2 : child ? FolderOpen : Folder)}<span class="grow">${esc(item.name)}</span></button>
          ${
            item.link || depth >= 8
              ? ''
              : button(
                  toggle,
                  child ? ChevronDown : ChevronRight,
                  '',
                  'expand',
                  t(child ? 'Collapse {name}' : 'Expand {name}', { name: item.name }),
                )
          }</div>${child ? `<div class="branch" style="--step:${depth < 4 ? 14 : 5}px">${tree(child, depth + 1)}</div>` : ''}`
      })
      .join('')
    const left = node.files + node.folders - node.entries.length
    const more =
      left > 0
        ? button(
            () => load(node.path, 'more', { query: node.query, offset: node.entries.length }),
            ChevronDown,
            t('Show {n} more', { n: left }),
            'entry more',
          )
        : ''
    const empty = node.query
      ? t('No names match.')
      : hidden
        ? t('This folder is empty.')
        : t('Nothing to show here.')
    return (rows || `<p class="none">${empty}</p>`) + more
  }

  /** Opens a terminal in a folder. Asks where only when there is a choice to make. */
  function pick(path = root?.path) {
    if (!path) return
    target = path
    request('targets')
  }
  function launch(sessions) {
    const path = target
    target = null
    if (!path) return
    const name = nameFor(path, sessions)
    if (!sessions.length) {
      request('launch', { path, name })
      return
    }
    const inside = sessions.filter((s) =>
      s.windows.some((w) => w.panes.some((p) => p.cwd === path)),
    )
    sheetCalls = []
    show(
      t('Open terminal'),
      `<p class="path">${wrapPath(shortPath(path))}</p>` +
        inside
          .map((s) =>
            row(
              later(() => open(s.token)),
              SquareTerminal,
              s.name,
              t('Open here now'),
              'strong',
            ),
          )
          .join('') +
        row(
          later(() => request('launch', { path, name })),
          Plus,
          t('New session “{name}”', { name }),
          '',
          'strong',
        ) +
        `<h3>${t('Add a window to')}</h3>` +
        sessions
          .map((s) =>
            row(
              later(() => request('launch', { path, token: s.token })),
              FolderPlus,
              s.name,
              windows(s.windows.length),
            ),
          )
          .join(''),
    )
  }

  const forbidden = () => here.here && problem === t('Connector may not see the files of this phone yet.')
  const trouble = () => `<p class="warning">${esc(problem)}</p>${forbidden() ? button(() => Connector.allow('files'), null, t('Allow access to all files'), 'solid full') : ''}`
  function list() {
    return `${crumbs()}${problem ? trouble() : ''}${tree(root)}`
  }
  const count = () => `${t(root.folders === 1 ? '{n} folder' : '{n} folders', { n: root.folders })} · ${t(root.files === 1 ? '{n} file' : '{n} files', { n: root.files })}`

  function html() {
    callbacks = []
    if (!root) {
      const page = `<header class="bar"><span class="circle ghost"></span><h1>${t('Folders')}</h1><span class="circle ghost"></span></header>${places()}
        ${problem ? trouble() : `<section class="panel" id="list" aria-busy="true"><p class="none">${t('Reading the folder…')}</p></section>`}`
      return page
    }
    requestAnimationFrame(() => {
      const el = $('.crumbs')
      if (el) el.scrollLeft = el.scrollWidth
    })
    const page = `<header class="bar">${button(() => root.path !== '/' && load(parent(root.path)), ArrowUp, '', 'circle', t('Up one folder'))}
      <div class="grow"><h1 class="clip">${esc(basename(root.path))}</h1><small id="count">${count()}</small></div>
      ${button(menu, Ellipsis, '', 'circle', t('Folder options'))}</header>
      ${
        finding
          ? `<label class="find">${icon(Search)}<input id="find" class="grow" placeholder="${esc(t('Search in {name}', { name: basename(root.path) }))}" value="${esc(root.query)}" enterkeyhint="search" spellcheck="false" autocomplete="off" autocapitalize="off">${button(stopFinding, X, '', '', t('Close search'))}</label>`
          : places()
      }
      ${
        carried
          ? `<div class="carry">${icon(FolderInput)}<span class="clip grow">${esc(basename(carried))}</span>${
              root.path === parent(carried) || within(root.path, carried) ? '' : button(drop, null, t('Move here'), 'solid')
            }${button(
              () => {
                carried = ''
                render()
              },
              X,
              '',
              'circle',
              t('Cancel'),
            )}</div>`
          : ''
      }
      <section class="panel tree" id="list" data-art="${artOf(root.path)}" aria-busy="${!!task}">${list()}</section>`
    return page
  }

  return {
    html,
    load,
    complete,
    back,
    launch,
    pick,
    pins,
    openFile,
    changed,
    reread,
    /** The network went away. What was asked for will not come. */
    interrupted() {
      task = target = null
      stale = []
      $('#list')?.setAttribute('aria-busy', 'false')
    },
    refresh: () => load(root?.path || home, 'refresh', { query: root?.query || '' }),
    run: (i) => (i[0] === 's' ? sheetCalls[i.slice(1)] : callbacks[i])?.(),
    /** While the filter field is in use only the list below it changes. */
    patch() {
      if (!finding || !root || !$('#find')) return false
      const field = $('#find')
      const page = document.createElement('div')
      page.innerHTML = html()
      $('#list').replaceWith(page.querySelector('#list'))
      $('#count').textContent = count()
      field.nextElementSibling.dataset.act = page.querySelector('#find').nextElementSibling.dataset.act
      return true
    },
    isStuck: () => !!problem && !task,
    ensure() {
      if (!task && !root && !problem) this.refresh()
    },
    reset() {
      root = task = target = null
      carried = ''
      stale = []
      history = []
      finding = false
      branches.clear()
      problem = ''
      if (isOpen()) hide()
    },
  }
}
