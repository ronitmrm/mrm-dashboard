/** On touch screens, focusing a text box on open brings up the keyboard over the
 *  panel, so focus the panel itself until the user taps a box. */
export function focusPanelOnTouch(event: Event) {
  if (
    event.defaultPrevented ||
    !window.matchMedia("(pointer: coarse)").matches
  )
    return
  event.preventDefault()
  ;(event.currentTarget as HTMLElement).focus({ preventScroll: true })
}

/** Typing in a drop-down brings up the tablet keyboard, which leaves too little
 *  room beside the box. globals.css then keeps the panel at the top of the
 *  screen, until it closes. */
export function markPanelTyping(event: {
  currentTarget: HTMLElement
  target: EventTarget
}) {
  const panel = event.currentTarget
  if (panel.dataset.typing !== undefined) return
  if (!(event.target instanceof HTMLInputElement)) return
  if (["checkbox", "radio"].includes(event.target.type)) return
  panel.parentElement?.style.setProperty(
    "--typing-left",
    `${panel.getBoundingClientRect().left}px`
  )
  panel.dataset.typing = ""
}
