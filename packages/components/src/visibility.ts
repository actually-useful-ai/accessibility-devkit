/** Whether an element is exposed by its own styles and its ancestor chain. */
export function isVisible(element: HTMLElement): boolean {
  if (element.closest('[hidden], [inert]')) return false;
  const view = element.ownerDocument.defaultView;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (view?.getComputedStyle(node).display === 'none') return false;
  }
  const visibility = view?.getComputedStyle(element).visibility;
  return visibility !== 'hidden' && visibility !== 'collapse';
}
