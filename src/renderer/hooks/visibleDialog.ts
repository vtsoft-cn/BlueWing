// A VPN challenge may remain mounted while the user consults another page.
// A hidden dialog must not block keyboard commands or connection feedback.
const dialogs = '[aria-modal="true"], [role="dialog"], [role="alertdialog"], dialog[open], .overlay-enter, .overlay-exit';

export function hasVisibleDialog(includeMenus = false) {
  const selector = includeMenus ? dialogs + ', [role="menu"], .bw-select-list[data-open="true"]' : dialogs;
  return Array.from(document.querySelectorAll(selector)).some(el => el.getClientRects().length);
}
