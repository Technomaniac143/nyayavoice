// The agora-token package ships no types for its decoder. Tests only use it to inspect tokens.
declare module 'agora-token/src/AccessToken2.js' {
  export class AccessToken2 {
    expire: number;
    services: Record<string, unknown>;
    from_string(token: string): boolean;
  }
}
