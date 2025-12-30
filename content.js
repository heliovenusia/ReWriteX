// Listens in every frame and returns the current selection or editable text.

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'MM_GRAB_SELECTION') {
    try {
      // 1) Try DOM selection
      const sel = window.getSelection && window.getSelection();
      const selectedText = sel && sel.toString ? sel.toString() : '';

      // 2) Try active element (inputs/textareas/contentEditable)
      let active = '';
      const ae = document.activeElement;

      // If it's a form control with selection range, prefer the selected part
      if (ae && 'value' in ae) {
        const start = ae.selectionStart != null ? ae.selectionStart : 0;
        const end   = ae.selectionEnd   != null ? ae.selectionEnd   : 0;
        if (end > start) {
          active = ae.value.slice(start, end);
        } else {
          active = ae.value || '';
        }
      } else if (ae && ae.isContentEditable) {
        // For contentEditable, fallback to selection text
        // (Many editors reflect selection into window.getSelection() anyway)
        // If no selection, try innerText as last resort (can be large)
        active = selectedText || (ae.innerText || '').trim();
      }

      const text = (selectedText || active || '').trim();
      sendResponse({ ok: true, text });
    } catch (e) {
      sendResponse({ ok: false, error: String(e) });
    }
    return true; // async
  }
});
