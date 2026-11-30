// Minimal Deno globals so `npm run check:functions` can type-check Edge Functions with Node's TypeScript.
declare const Deno: { env: { get(name: string): string | undefined }; serve(handler: (req: Request) => Response | Promise<Response>): unknown };
