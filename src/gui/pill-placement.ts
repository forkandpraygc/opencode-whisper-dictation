export const PILL_ATTRIBUTE = "data-whisper-dictation"
export const PILL_ACTION_VALUE = "action"
export const HOST_HIDDEN_ATTRIBUTE = "data-whisper-host-hidden"

export const PILL_PLACEMENT_CSS = `
[${HOST_HIDDEN_ATTRIBUTE}="true"] {
  display: none !important;
}
[${PILL_ATTRIBUTE}="${PILL_ACTION_VALUE}"] {
  margin-inline-end: 8px !important;
}
[${PILL_ATTRIBUTE}="${PILL_ACTION_VALUE}"][data-tone="danger"] svg {
  color: var(--v2-state-fg-danger, #e5484d);
}
[${PILL_ATTRIBUTE}="${PILL_ACTION_VALUE}"][data-tone="warning"] svg {
  color: var(--v2-state-fg-warning, #f5a524);
}
[${PILL_ATTRIBUTE}="${PILL_ACTION_VALUE}"][data-tone="success"] svg {
  color: var(--v2-state-fg-success, #30a46c);
}
`

/** Sizes the icon's root <svg> and marks it decorative; the markup comes from the bundled icon files. */
export function normalizeIcon(svg: string): string {
  return svg
    .trim()
    .replace(/^<svg\b/, '<svg data-slot="icon-svg" class="size-4" aria-hidden="true" focusable="false"')
}

export type ActionButtonTone = "success" | "warning" | "danger"

export interface ActionButtonView {
  title: string
  icon: string
  tone?: ActionButtonTone
  run(): void
}

export interface PillPlacementOptions {
  getHostTitles: () => readonly string[]
  getButtonView: () => ActionButtonView
}

export interface PillPlacementHandle {
  sync(): void
  dispose(): void
}

interface PlacedButton {
  button: HTMLButtonElement
  submit: HTMLElement
  submitClass: string
}

const PLUGIN_PILL_SELECTOR = 'button[data-slot="session-plugin-pill"][data-composer-pill]'
const COMPOSER_DOCK_SELECTOR = '[data-component="session-composer-dock"]'
const COMPOSER_ACTIONS_SELECTOR = '[data-slot="composer-actions"]'
const COMPOSER_FORM_SELECTOR = 'form[data-component="composer"]'
const SUBMIT_SELECTOR = '[data-action="composer-submit"]'

/**
 * OpenCode renders plugin composer pills in the lane above the composer. We hide our own host pill
 * (it stays in the DOM as an anchor) and place a button into the composer's actions row, right before
 * the send button. The button is a shallow clone of the send button itself, so it uses the same classes,
 * size, border, radius and colors, and follows the active theme. The clone is replaced only when the
 * send button changes; otherwise the existing element is updated in place.
 */
export function installPillPlacement(options: PillPlacementOptions, doc: Document = document): PillPlacementHandle {
  let disposed = false
  let scheduled = false
  let frame: number | undefined
  const placed = new Map<HTMLElement, PlacedButton>()
  let currentRun: (() => void) | undefined

  const dropEntry = (host: HTMLElement, entry: PlacedButton) => {
    entry.button.remove()
    placed.delete(host)
  }

  const findActions = (anchor: HTMLElement): HTMLElement | undefined => {
    const dock = anchor.closest(COMPOSER_DOCK_SELECTOR)
    if (dock) {
      const inDock =
        dock.querySelector<HTMLElement>(`${COMPOSER_FORM_SELECTOR} ${COMPOSER_ACTIONS_SELECTOR}`) ??
        dock.querySelector<HTMLElement>(COMPOSER_ACTIONS_SELECTOR)
      if (inDock) return inDock
    }
    let ancestor = anchor.parentElement
    for (let depth = 0; ancestor && ancestor !== doc.body && depth < 6; depth++) {
      const found = ancestor.querySelector<HTMLElement>(COMPOSER_ACTIONS_SELECTOR)
      if (found) return found
      ancestor = ancestor.parentElement
    }
    return undefined
  }

  const cloneFromSubmit = (submit: HTMLElement): HTMLButtonElement => {
    const button = submit.cloneNode(false) as HTMLButtonElement
    button.removeAttribute("id")
    button.removeAttribute("name")
    button.removeAttribute("disabled")
    button.removeAttribute("aria-busy")
    button.removeAttribute("tabindex")
    button.setAttribute("data-action", "whisper-dictation")
    button.setAttribute(PILL_ATTRIBUTE, PILL_ACTION_VALUE)
    button.type = "button"
    button.addEventListener("mousedown", (event) => event.preventDefault())
    button.addEventListener("click", (event) => {
      event.preventDefault()
      event.stopPropagation()
      currentRun?.()
    })
    return button
  }

  const applyView = (button: HTMLButtonElement, view: ActionButtonView) => {
    if (button.getAttribute("data-whisper-title") !== view.title) {
      button.setAttribute("data-whisper-title", view.title)
      button.setAttribute("aria-label", view.title)
      button.setAttribute("title", view.title)
    }
    if (button.getAttribute("data-whisper-icon-key") !== view.icon) {
      button.setAttribute("data-whisper-icon-key", view.icon)
      button.innerHTML = normalizeIcon(view.icon)
    }
    if (view.tone) button.setAttribute("data-tone", view.tone)
    else button.removeAttribute("data-tone")
  }

  const scan = () => {
    if (disposed) return
    const view = options.getButtonView()
    currentRun = view.run
    const titles = new Set(
      options.getHostTitles().filter((title): title is string => typeof title === "string" && title.length > 0),
    )

    for (const [host, entry] of [...placed]) {
      if (!host.isConnected || !entry.submit.isConnected || !entry.button.isConnected) dropEntry(host, entry)
    }

    for (const pill of Array.from(doc.querySelectorAll<HTMLElement>(PLUGIN_PILL_SELECTOR))) {
      const ours =
        pill.getAttribute(HOST_HIDDEN_ATTRIBUTE) === "true" || titles.has(pill.getAttribute("aria-label") ?? "")
      if (!ours) continue
      pill.setAttribute(HOST_HIDDEN_ATTRIBUTE, "true")

      const actions = findActions(pill)
      if (!actions) continue
      const submit = actions.querySelector<HTMLElement>(SUBMIT_SELECTOR)
      const host = submit?.parentElement
      if (!submit || !host) continue

      let entry = placed.get(host)
      if (!entry || entry.submit !== submit || entry.submitClass !== submit.className) {
        if (entry) dropEntry(host, entry)
        entry = { button: cloneFromSubmit(submit), submit, submitClass: submit.className }
        placed.set(host, entry)
      }
      try {
        if (entry.button.parentElement !== host || entry.button.nextElementSibling !== submit) {
          host.insertBefore(entry.button, submit)
        }
      } catch {
        dropEntry(host, entry)
      }
    }

    for (const entry of placed.values()) applyView(entry.button, view)
  }

  const schedule = () => {
    if (disposed || scheduled) return
    scheduled = true
    frame = requestAnimationFrame(() => {
      scheduled = false
      frame = undefined
      scan()
    })
  }

  const observer = new MutationObserver(schedule)
  observer.observe(doc.documentElement, { childList: true, subtree: true })
  schedule()

  return {
    sync() {
      if (disposed) return
      scan()
    },
    dispose() {
      disposed = true
      observer.disconnect()
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = undefined
      for (const entry of placed.values()) entry.button.remove()
      placed.clear()
      for (const pill of Array.from(doc.querySelectorAll<HTMLElement>(`[${HOST_HIDDEN_ATTRIBUTE}="true"]`))) {
        pill.removeAttribute(HOST_HIDDEN_ATTRIBUTE)
      }
      currentRun = undefined
    },
  }
}
