import puppeteer, { type Browser } from 'puppeteer-core';

/** Turns invoice HTML into an A4 PDF with one shared headless browser (D14). */
export interface PdfMaker {
  make(html: string): Promise<Uint8Array>;
  close(): Promise<void>;
}

/** A small server may need a minute to start Chromium or draw a page; the defaults are 30 s. */
const TIMEOUT_MS = 120_000;
/** Chromium takes more memory than the rest together, so it stays open only while bills keep coming. */
const IDLE_MS = 60_000;

export function createPdfMaker(chromePath: string, options: { noSandbox?: boolean } = {}): PdfMaker {
  let browser: Promise<Browser> | null = null;
  let pages = 0;
  let idle: NodeJS.Timeout | undefined;
  const open = () => {
    if (browser) return browser;
    const mine: Promise<Browser> = puppeteer
      .launch({
        executablePath: chromePath,
        headless: true,
        timeout: TIMEOUT_MS,
        args: ['--no-first-run', '--disable-extensions', ...(options.noSandbox ? ['--no-sandbox'] : [])],
      })
      .then((b) => {
        // A crashed browser is opened again on the next job.
        b.on('disconnected', () => {
          if (browser === mine) browser = null;
        });
        return b;
      })
      .catch((err: unknown) => {
        if (browser === mine) browser = null;
        throw err;
      });
    browser = mine;
    return mine;
  };

  const close = async () => {
    clearTimeout(idle);
    const current = browser;
    browser = null;
    if (current) await (await current).close();
  };

  return {
    async make(html) {
      clearTimeout(idle);
      pages++;
      try {
        return await draw(html);
      } finally {
        if (--pages === 0) {
          idle = setTimeout(() => void close().catch(() => undefined), IDLE_MS);
          idle.unref();
        }
      }
    },
    close,
  };

  async function draw(html: string): Promise<Uint8Array> {
    const page = await (await open()).newPage();
    try {
      page.setDefaultTimeout(TIMEOUT_MS);
      // The template embeds its fonts; nothing may be fetched from the network.
      await page.setRequestInterception(true);
      page.on('request', (request) => {
        if (request.isInterceptResolutionHandled()) return;
        void (request.url().startsWith('data:') ? request.continue() : request.abort());
      });
      await page.setContent(html, { waitUntil: 'load' });
      return await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true, timeout: TIMEOUT_MS });
    } finally {
      await page.close();
    }
  }
}
