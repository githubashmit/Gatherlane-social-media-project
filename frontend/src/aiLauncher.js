export function openPrivateAi(text = '') {
  window.dispatchEvent(new CustomEvent('gatherlane:open-ai', { detail: { text } }))
}
