import { readSafariReceipt } from './lib/pwaReceiptPrint';
import { buildCombinedOpenStoreOrdersPrintHtml, buildOpenStoreOrderSummaryPrintHtml, buildOrderPrintSlipHtml } from './views/Orders';

function renderReceipt() {
  window.removeEventListener('hashchange', renderReceipt);
  try {
    const receipt = readSafariReceipt(window.location.hash);
    // Do not retain the printed snapshot in the address bar or send it to the server.
    window.history.replaceState(null, '', window.location.pathname);
    let html: string;
    if (receipt.kind === 'order') html = buildOrderPrintSlipHtml(receipt.storeLabel, receipt.lines, receipt.dateLabel);
    else if (receipt.kind === 'summary') html = buildOpenStoreOrderSummaryPrintHtml(receipt.summary);
    else if (receipt.selectedReceipt !== undefined) {
      const slip = receipt.slips[receipt.selectedReceipt - 1];
      html = receipt.selectedReceipt === 0
        ? buildOpenStoreOrderSummaryPrintHtml(receipt.summary)
        : buildOrderPrintSlipHtml(slip.storeLabel, slip.lines, slip.dateLabel);
    } else html = buildCombinedOpenStoreOrdersPrintHtml(receipt.summary, receipt.slips);
    document.open();
    document.write(html);
    document.close();
  } catch {
    const message = document.createElement('p');
    message.setAttribute('role', 'alert');
    message.textContent = '列印連結無效或不完整，請回訂單管理重新開啟單據。';
    document.body.replaceChildren(message);
  }
  // Safari can reuse its existing receipt tab for another fragment-only link.
  window.addEventListener('hashchange', renderReceipt);
}
renderReceipt();
