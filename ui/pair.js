// Pairing: the first page, the camera that reads the computer's code, and typing it instead.
import jsQR from 'jsqr'
import { ExternalLink, Keyboard, ScanLine, X } from 'lucide'
import { $, btn, esc, icon, tick } from './dom.js'
import { t } from './i18n.js'
import logo from './logo.webp'
import { ask, show } from './sheet.js'

const CODE = /^(connector:)?100\.\d+\.\d+\.\d+:\d+\/[a-z0-9-]{16,24}$/i

export function welcome(languages) {
  const step = (n, text, extra = '') => `<li><b class="dot">${n}</b><div class="grow">${text}${extra}</div></li>`
  return `<header class="welcome"><img src="${logo}" alt="" /><h1>Connector</h1>
      <p>${t('The terminals of your Linux computer, on this phone.')}</p></header>
    <section class="hero aura dusk"><ol class="steps">
      ${step(1, t('Turn on Tailscale on this phone and on the computer.'))}
      ${step(2, t('On the computer, run'), ' <code>connector pair</code>')}
      ${step(3, t('Scan the code it shows.'))}
    </ol>
    <div class="between">${btn('scan', ScanLine, t('Scan the code'), 'solid grow')}${btn('type', Keyboard, '', 'circle bare', t('Type the code'))}</div></section>
    <div class="links">${btn('guide', ExternalLink, t('Set up the computer'), 'outline')}${btn('tailscale', ExternalLink, 'Tailscale', 'outline')}</div>
    ${languages}`
}

/** `found(code)` gets a code that looks right; the computer decides whether it is. */
export function pairing(found) {
  const box = $('#scanner')
  let stream = null,
    timer = 0

  function close() {
    clearTimeout(timer)
    stream?.getTracks().forEach((track) => track.stop())
    stream = null
    box.hidden = true
    box.replaceChildren()
  }

  function type() {
    close()
    ask(t('Type the code'), {
      placeholder: '100.x.y.z:12345/BCGH-…',
      keyboard: 'url',
      submit: t('Pair'),
      accept(value) {
        const code = value.replace(/\s/g, '')
        if (!CODE.test(code)) return t('Copy the whole line, for example 100.101.102.103:41234/BCGH-KLMN-PQTV-3479.')
        // The sheet closes after this; the next one has to open on top of nothing.
        setTimeout(() => found(code))
      },
    })
  }

  async function scan() {
    close()
    box.hidden = false
    box.innerHTML = `<video playsinline muted></video><div class="frame"></div>
      <header>${btn('stopScan', X, '', 'circle', t('Close'))}</header>
      <footer><p>${t('Point the camera at the code on the computer.')}</p>${btn('type', Keyboard, t('Type the code'), 'outline')}</footer>`
    const video = box.querySelector('video')
    let live
    try {
      live = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      })
    } catch {
      if (box.hidden) return
      close()
      show(
        t('The camera is not available'),
        `<p>${t('Allow the camera for Connector in the Android settings, or type the code.')}</p>${btn('type', Keyboard, t('Type the code'), 'solid full')}`,
      )
      return
    }
    if (box.hidden || !video.isConnected) return live.getTracks().forEach((track) => track.stop())
    stream = live
    video.srcObject = live
    await video.play().catch(() => {})
    const canvas = document.createElement('canvas'),
      pen = canvas.getContext('2d', { willReadFrequently: true }),
      size = (canvas.width = canvas.height = 480)
    const look = () => {
      if (stream !== live) return
      // The square in the middle, which is what the frame on screen shows.
      const side = Math.min(video.videoWidth, video.videoHeight)
      if (side) {
        pen.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, size, size)
        const text = jsQR(pen.getImageData(0, 0, size, size).data, size, size, { inversionAttempts: 'dontInvert' })?.data
        if (text && CODE.test(text)) {
          tick()
          close()
          found(text)
          return
        }
        if (text) box.querySelector('p').textContent = t('This is not a Connector code.')
      }
      timer = setTimeout(look, 120)
    }
    look()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && stream) close()
  })

  return {
    scan,
    type,
    close,
    get isOpen() {
      return !box.hidden
    },
    /** While someone answers on the computer. */
    waiting() {
      show(
        t('Confirm on the computer'),
        `<p>${t('Answer {key} in the terminal that shows the code.', { key: '<b>y</b>' })}</p>${btn('stopPairing', null, t('Cancel'), 'outline full')}`,
      )
    },
    failed(message) {
      show(
        t('Not paired'),
        `<p>${esc(message)}</p><div class="between">${btn('type', Keyboard, t('Type the code'), 'outline grow')}${btn('scan', ScanLine, t('Scan again'), 'solid grow')}</div>`,
      )
    },
  }
}
