// Hands an exported file to the user in a browser, which has no share sheet for files: the CSV is
// downloaded, and the statement opens the print window, where it can be saved as a PDF.

export async function shareCsv(csv: string, name: string, _title: string): Promise<void> {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function sharePdf(html: string, _title: string): Promise<void> {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
  await new Promise<void>((resolve) => {
    frame.onload = () => resolve();
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
  const page = frame.contentWindow;
  if (!page) throw new Error('Couldn’t open the print window.');
  page.addEventListener('afterprint', () => setTimeout(() => frame.remove(), 0));
  page.focus();
  page.print();
}
