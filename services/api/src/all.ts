// The API and the worker in one process, for a free host that runs only one (D37).
// Render gives a web service its own address; bill links and PDFs use it unless PUBLIC_BASE_URL is set.
process.env['PUBLIC_BASE_URL'] ||= process.env['RENDER_EXTERNAL_URL'] ?? '';

await import('./http/server.js');
await import('./worker/main.js');
