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
