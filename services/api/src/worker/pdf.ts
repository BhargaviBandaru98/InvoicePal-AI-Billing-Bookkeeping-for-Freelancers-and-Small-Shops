import puppeteer, { type Browser } from 'puppeteer-core';

/** Turns invoice HTML into an A4 PDF with one shared headless browser (D14). */
export interface PdfMaker {
  make(html: string): Promise<Uint8Array>;
  close(): Promise<void>;
}

export function createPdfMaker(chromePath: string, options: { noSandbox?: boolean } = {}): PdfMaker {
  let browser: Promise<Browser> | null = null;
  const open = () => {
    browser ??= puppeteer
      .launch({
        executablePath: chromePath,
        headless: true,
        args: ['--no-first-run', '--disable-extensions', ...(options.noSandbox ? ['--no-sandbox'] : [])],
      })
      .then((b) => {
        // A crashed browser is opened again on the next job.
        b.on('disconnected', () => {
          browser = null;
        });
        return b;
      })
      .catch((err: unknown) => {
        browser = null;
        throw err;
      });
    return browser;
  };

  return {
    async make(html) {
      const page = await (await open()).newPage();
      try {
        // The template embeds its fonts; nothing may be fetched from the network.
        await page.setRequestInterception(true);
        page.on('request', (request) => {
          if (request.isInterceptResolutionHandled()) return;
          void (request.url().startsWith('data:') ? request.continue() : request.abort());
        });
        await page.setContent(html, { waitUntil: 'load' });
        return await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
      } finally {
        await page.close();
      }
    },
    async close() {
      const current = browser;
      browser = null;
      if (current) await (await current).close();
    },
  };
}
