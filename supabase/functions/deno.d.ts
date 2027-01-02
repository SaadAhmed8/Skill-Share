// Ambient Deno runtime declarations for IDE type-checking of Supabase Edge Functions.
// Ignored at runtime by Supabase Edge Functions (Deno provides the real global Deno object).

declare namespace Deno {
  const env: {
    get(key: string): string | undefined;
    toObject(): Record<string, string>;
  };

  function serve(
    handler: (req: Request) => Response | Promise<Response>
  ): { finished: Promise<void>; shutdown(): Promise<void> };
}
